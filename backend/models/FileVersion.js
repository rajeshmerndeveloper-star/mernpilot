const mongoose = require('mongoose')

// Every time a file is about to be overwritten (manual save, AI Doctor fix,
// AI Chat "apply edit", or a history restore), we snapshot the content it
// HAD before the overwrite. That gives every file a real, persistent
// version history — not tied to any one chat/component's in-memory state,
// and it survives switching files, closing tabs, or reloading the page.
const fileVersionSchema = new mongoose.Schema({
  project:  { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
  filePath: { type: String, required: true },
  content:  { type: String, required: true },
  source:   { type: String, enum: ['manual', 'ai', 'restore'], default: 'manual' },
  label:    { type: String, default: '' }, // short human note, e.g. "AI fix: null pointer in Cart.jsx"
}, { timestamps: true })

fileVersionSchema.index({ project: 1, filePath: 1, createdAt: -1 })

module.exports = mongoose.model('FileVersion', fileVersionSchema)
