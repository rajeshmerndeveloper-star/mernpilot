// services/fileHistory.js
const fs = require('fs')
const FileVersion = require('../models/FileVersion')

const MAX_VERSIONS_PER_FILE = 25

// Snapshot the CURRENT on-disk content of a file BEFORE something overwrites
// it. Call this right before every fs.writeFileSync to that path.
const snapshotVersion = async ({ projectId, filePath, source = 'manual', label = '' }) => {
  if (!fs.existsSync(filePath)) return null
  const content = fs.readFileSync(filePath, 'utf-8')

  const doc = await FileVersion.create({ project: projectId, filePath, content, source, label })

  // Prune old versions beyond the cap so history doesn't grow unbounded
  const versions = await FileVersion.find({ project: projectId, filePath })
    .sort({ createdAt: -1 }).select('_id').skip(MAX_VERSIONS_PER_FILE)
  if (versions.length) {
    await FileVersion.deleteMany({ _id: { $in: versions.map(v => v._id) } })
  }
  return doc
}
// Back-compat: callers that only want the previous content
const snapshotBeforeOverwrite = async (args) => (await snapshotVersion(args))?.content ?? null

const listVersions = ({ projectId, filePath }) =>
  FileVersion.find({ project: projectId, filePath })
    .sort({ createdAt: -1 })
    .limit(MAX_VERSIONS_PER_FILE)
    .select('-content') // keep the list light — content fetched only on restore

const getVersion = ({ projectId, filePath, versionId }) =>
  FileVersion.findOne({ _id: versionId, project: projectId, filePath })

// Restore a past version onto disk. Snapshots the CURRENT content first
// (tagged 'restore') so restoring is itself undoable — no dead ends.
const restoreVersion = async ({ projectId, filePath, versionId }) => {
  const version = await getVersion({ projectId, filePath, versionId })
  if (!version) throw new Error('That version was not found (it may have been pruned).')

  await snapshotBeforeOverwrite({
    projectId, filePath, source: 'restore',
    label: `Before restoring version from ${version.createdAt.toLocaleString()}`,
  })

  fs.writeFileSync(filePath, version.content, 'utf-8')
  return { filePath, content: version.content, restoredFrom: version.createdAt }
}

module.exports = { snapshotVersion, snapshotBeforeOverwrite, listVersions, getVersion, restoreVersion, MAX_VERSIONS_PER_FILE }
