// services/git.js — local git operations + one-click GitHub repo + plain-language git commands
// Wraps isomorphic-git. Local operations (init, log, status, diff, stage, commit, branch, merge)
// never touch the network. Push/pull/create-repo reach GitHub only when the caller supplies a token
// for that request — tokens are never written to disk, .git/config or the database.

const fs = require('fs')
const path = require('path')
const git = require('isomorphic-git')
const http = require('isomorphic-git/http/node')
const { diffLines } = require('diff')
const gemini = require('./gemini')

const DEFAULT_BRANCH = 'main'
const AUTHOR_FALLBACK = { name: 'MERNPilot User', email: 'dev@mernpilot.local' }
const GITIGNORE = [
  '# dependencies', 'node_modules/', '',
  '# env & secrets', '.env', '.env.*', '!.env.example', '',
  '# build output', 'dist/', 'build/', 'coverage/', '',
  '# logs & os files', '*.log', '.DS_Store', 'Thumbs.db', '',
].join('\n')

const isRepo = (dir) => !!dir && fs.existsSync(path.join(dir, '.git'))
const requireDir = (dir) => { if (!dir || !fs.existsSync(dir)) throw new Error('Project folder was not found on disk. Open the correct project folder and try again.') }
const requireRepo = (dir) => {
  if (!isRepo(dir)) throw new Error('This folder is not a git repository. Run "git init" in the project first.')
}

const safeJoin = (dir, filepath) => {
  const root = path.resolve(dir), abs = path.resolve(dir, filepath)
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new Error(`Refusing to touch a path outside the project: ${filepath}`)
  return abs
}

const hasCommits = async (dir) => {
  try { await git.resolveRef({ fs, dir, ref: 'HEAD' }); return true } catch { return false }
}

// Branch name currently checked out, even on an unborn branch (fresh `git init`, no commits yet)
const headName = (dir) => {
  try {
    const head = fs.readFileSync(path.join(dir, '.git', 'HEAD'), 'utf-8').trim()
    const m = head.match(/^ref:\s*refs\/heads\/(.+)$/)
    if (m) return m[1]
  } catch { /* detached or unreadable */ }
  return null
}

// ── Init ───────────────────────────────────────────────────────────────────────
const init = async (dir, { defaultBranch = DEFAULT_BRANCH } = {}) => {
  requireDir(dir)
  if (isRepo(dir)) {
    const b = await branches(dir)
    return { created: false, branch: b.current, gitignoreCreated: false }
  }
  await git.init({ fs, dir, defaultBranch })
  let gitignoreCreated = false
  const gi = path.join(dir, '.gitignore')
  if (!fs.existsSync(gi)) { fs.writeFileSync(gi, GITIGNORE); gitignoreCreated = true }
  return { created: true, branch: defaultBranch, gitignoreCreated }
}

// ── Commit history ─────────────────────────────────────────────────────────────
const log = async (dir, depth = 30) => {
  requireRepo(dir)
  let commits
  try { commits = await git.log({ fs, dir, depth }) } catch (e) {
    if (/Could not find|NotFound|no such ref/i.test(`${e.code} ${e.message}`)) return []
    throw e
  }
  return commits.map(c => ({
    oid: c.oid,
    message: c.commit.message.trim(),
    author: c.commit.author.name,
    email: c.commit.author.email,
    date: new Date(c.commit.author.timestamp * 1000).toISOString(),
  }))
}

// ── Current branch + all branches ──────────────────────────────────────────────
const branches = async (dir) => {
  requireRepo(dir)
  const all = await git.listBranches({ fs, dir })
  const current = (await git.currentBranch({ fs, dir, fullname: false })) || headName(dir) || DEFAULT_BRANCH
  return { current, all: all.length ? all : [current] }
}

// Minimal .gitignore matcher (isomorphic-git does not apply .gitignore itself). Keeps node_modules and
// .env files out of status/stage/commit, so a one-click push can never upload secrets.
const ignoreMatcher = (dir) => {
  const rules = []
  try {
    for (const line of fs.readFileSync(path.join(dir, '.gitignore'), 'utf-8').split(/\r?\n/)) {
      const l = line.trim()
      if (!l || l.startsWith('#')) continue
      const neg = l.startsWith('!')
      let p = (neg ? l.slice(1) : l).trim()
      const dirOnly = p.endsWith('/'); if (dirOnly) p = p.slice(0, -1)
      const anchored = p.startsWith('/'); if (anchored) p = p.slice(1)
      if (!p) continue
      const body = p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*')
      rules.push({ neg, dirOnly, re: new RegExp((anchored || p.includes('/') ? '^' : '(^|/)') + body + (dirOnly ? '(/|$)' : '$')) })
    }
  } catch { /* no .gitignore */ }
  return (fp) => {
    const norm = fp.replace(/\\/g, '/')
    const parts = norm.split('/')
    let ignored = false
    for (const r of rules) {
      let hit = r.re.test(norm)
      if (!hit) for (let i = 1; i < parts.length && !hit; i++) hit = r.re.test(parts.slice(0, i).join('/') + (r.dirOnly ? '/' : ''))
      if (hit) ignored = !r.neg
    }
    return ignored
  }
}

// ── Working tree status (which files changed, added, deleted) ─────────────────
const STATUS_LABELS = {
  '0,2,0': 'added (untracked)',
  '0,2,2': 'added (staged)',
  '0,2,3': 'added (staged)',
  '0,0,0': 'deleted',
  '1,0,0': 'deleted',
  '1,0,1': 'deleted (staged)',
  '1,1,1': 'unmodified',
  '1,1,2': 'modified',
  '1,2,2': 'modified (staged)',
  '1,2,1': 'modified (unstaged)',
  '1,2,3': 'modified (staged)',
}

const status = async (dir) => {
  requireRepo(dir)
  const ignored = ignoreMatcher(dir)
  const matrix = await git.statusMatrix({ fs, dir })
  const rows = []
  for (const [filepath, head, workdir, stage] of matrix) {
    if (filepath.startsWith('.git/') || filepath.startsWith('.git\\') || filepath === '.git') continue
    if (head === 1 && workdir === 1 && stage === 1) continue // unmodified
    if (head === 0 && ignored(filepath)) continue           // untracked + ignored (node_modules, .env …)
    const label = STATUS_LABELS[`${head},${workdir},${stage}`] || (workdir === 0 ? 'deleted' : head === 0 ? 'added (untracked)' : 'modified')
    rows.push({ filepath, status: label, staged: stage !== head && stage === workdir })
  }
  return rows
}

// ── Diff a single file against HEAD ────────────────────────────────────────────
const diffFile = async (dir, filepath) => {
  requireRepo(dir)
  safeJoin(dir, filepath)
  let headContent = ''
  try {
    const commitOid = await git.resolveRef({ fs, dir, ref: 'HEAD' })
    const { blob } = await git.readBlob({ fs, dir, oid: commitOid, filepath })
    headContent = Buffer.from(blob).toString('utf-8')
  } catch { /* file is new, no HEAD version */ }

  let currentContent = ''
  const abs = safeJoin(dir, filepath)
  try { currentContent = fs.readFileSync(abs, 'utf-8') } catch { /* file was deleted */ }
  const parts = diffLines(headContent, currentContent).map(p => ({
    added: !!p.added, removed: !!p.removed, value: p.value,
  }))
  return { filepath, diff: parts }
}

// ── Stage files (adds new/modified, removes deleted) ──────────────────────────
const stage = async (dir, filepaths) => {
  requireRepo(dir)
  for (const fp of filepaths || []) {
    const abs = safeJoin(dir, fp)
    if (fs.existsSync(abs)) await git.add({ fs, dir, filepath: fp })
    else await git.remove({ fs, dir, filepath: fp })
  }
  return { staged: filepaths || [] }
}

// ── Commit staged changes ────────────────────────────────────────────────────────
const commit = async (dir, message, author = AUTHOR_FALLBACK) => {
  requireRepo(dir)
  if (!message?.trim()) throw new Error('Commit message is required.')
  const oid = await git.commit({ fs, dir, message: message.trim(), author })
  return { oid, message: message.trim() }
}

// Stage every change and commit it in one go
const commitAll = async (dir, message, author = AUTHOR_FALLBACK) => {
  requireRepo(dir)
  const changed = await status(dir)
  if (!changed.length) throw new Error('Nothing to commit — the working tree is clean.')
  await stage(dir, changed.map(f => f.filepath))
  return commit(dir, message, author)
}

const quickMessage = (changed) => (changed.length === 1
  ? `chore: update ${path.basename(changed[0].filepath)}`
  : `chore: update ${changed.length} files`)

// ── AI-generated commit message from the working tree diff ───────────────────
const generateCommitMessage = async (dir) => {
  requireRepo(dir)
  const st = await status(dir)
  const changed = st.filter(f => f.status !== 'unmodified')
  if (!changed.length) throw new Error('No changes to describe.')

  const summary = changed.slice(0, 40).map(f => `${f.status}: ${f.filepath}`).join('\n')
  const prompt = `You are writing a git commit message for a MERN project.

Changed files:
${summary}

Write ONE concise conventional-commit style message (e.g. "fix: correct JWT expiry check in authController").
Respond with ONLY the commit message, nothing else, no quotes.`

  try {
    const message = await gemini.completeWithFallback({
      messages: [{ role: 'user', content: prompt }], maxTokens: 200, temperature: 0.4, timeoutMs: 20000, maxTries: 2,
    })
    const clean = String(message || '').trim().replace(/^["'`]|["'`]$/g, '').split('\n')[0].trim()
    if (clean) return clean
  } catch (e) {
    throw new Error(`AI could not write a commit message (${String(e.message || e).slice(0, 160)}). Type one manually or use "commit pannu" to auto-generate.`)
  }
  throw new Error('AI returned an empty commit message. Type one manually.')
}

// ── Remotes configured for this repo (e.g. origin -> github URL) ──────────────
const listRemotes = async (dir) => {
  requireRepo(dir)
  return git.listRemotes({ fs, dir })
}

const cleanRemoteUrl = (url) => {
  const u = String(url || '').trim()
  if (!/^(https:\/\/|http:\/\/|ssh:\/\/|git@)[^\s]+$/i.test(u) || /^http:\/\//i.test(u)) {
    throw new Error('Remote URL must be an https:// (or git@github.com:user/repo.git) address.')
  }
  return u
}

const addRemote = async (dir, { name = 'origin', url } = {}) => {
  requireRepo(dir)
  const clean = cleanRemoteUrl(url)
  const remote = String(name || 'origin').trim() || 'origin'
  if (!/^[\w.-]+$/.test(remote)) throw new Error('Remote name can only contain letters, numbers, dot, dash and underscore.')
  await git.addRemote({ fs, dir, remote, url: clean, force: true })
  return { remote, url: clean }
}

// ── Push the current branch to a remote ────────────────────────────────────────
// Credentials are used for THIS call only — never written to disk or DB.
const push = async (dir, { remote = 'origin', ref, username, token }) => {
  requireRepo(dir)
  if (!token) throw new Error('A GitHub personal access token is required to push.')
  if (!(await hasCommits(dir))) throw new Error('Nothing to push yet — make your first commit first.')

  const remotes = await listRemotes(dir)
  if (!remotes.some(r => r.remote === remote)) {
    throw new Error(`No "${remote}" remote configured. Create a GitHub repo or add a remote URL first.`)
  }

  const branch = ref || (await git.currentBranch({ fs, dir })) || headName(dir) || DEFAULT_BRANCH
  let result
  try {
    result = await git.push({
      fs, http, dir, remote, ref: branch,
      onAuth: () => ({ username: username || 'x-access-token', password: token }),
      onAuthFailure: () => ({ cancel: true }),
    })
  } catch (e) {
    throw new Error(githubPushError(e, branch))
  }
  if (result?.errors?.length) throw new Error(result.errors.map(x => x.message || x).join('; '))
  if (result?.error) throw new Error(`Push rejected: ${result.error}`)
  if (result && result.ok === false) throw new Error('Push was rejected by the remote. Pull first (or check your token has write access), then push again.')
  return { branch, remote, ok: true }
}

const githubPushError = (e, branch) => {
  const msg = String(e?.data?.message || e?.message || e)
  if (/401|Unauthorized|authentication/i.test(msg) || e?.code === 'HttpError' && e?.data?.statusCode === 401) return 'GitHub rejected the credentials (401). Check your username and Personal Access Token (needs "repo" scope).'
  if (/403|forbidden/i.test(msg)) return 'GitHub refused the push (403) — the token needs write access to this repository.'
  if (/fetch first|non-fast-forward|rejected/i.test(msg)) return `GitHub has commits that your local "${branch}" branch does not have. Pull first, then push again.`
  if (/ENOTFOUND|EAI_AGAIN|fetch failed/i.test(msg)) return 'Could not reach github.com — check your internet/DNS connection and retry.'
  return msg
}

// ── Pull the current branch from a remote ──────────────────────────────────────
const pull = async (dir, { remote = 'origin', ref, username, token, authorName, authorEmail }) => {
  requireRepo(dir)
  if (!token) throw new Error('A GitHub personal access token is required to pull.')

  const remotes = await listRemotes(dir)
  if (!remotes.some(r => r.remote === remote)) {
    throw new Error(`No "${remote}" remote configured. Create a GitHub repo or add a remote URL first.`)
  }

  const branch = ref || (await git.currentBranch({ fs, dir })) || headName(dir) || DEFAULT_BRANCH
  try {
    const res = await git.pull({
      fs, http, dir, remote, ref: branch, singleBranch: true,
      author: { name: authorName || AUTHOR_FALLBACK.name, email: authorEmail || AUTHOR_FALLBACK.email },
      onAuth: () => ({ username: username || 'x-access-token', password: token }),
      onAuthFailure: () => ({ cancel: true }),
    })
    return { branch, remote, ok: true, oid: res?.oid }
  } catch (e) {
    if (e.code === 'MergeConflictError' || e.name === 'MergeConflictError') {
      const files = (e.data?.filepaths || []).slice(0, 8).join(', ')
      throw new Error(`Pull stopped — merge conflicts in: ${files || 'some files'}. Commit or discard your local changes, then pull again.`)
    }
    if (e.code === 'FastForwardError') throw new Error('Local and remote history have diverged — merge the branch or commit your work first, then pull again.')
    throw new Error(githubPushError(e, branch))
  }
}

// ── Branches: create / switch / delete / merge ─────────────────────────────────
const validBranch = (name) => {
  const n = String(name || '').trim()
  if (!n || n.length > 80 || !/^(?![-./])(?!.*\.\.)(?!.*\/\/)(?!.*@\{)[A-Za-z0-9._/-]+$/.test(n) || /[./]$|\.lock$/.test(n)) {
    throw new Error('Invalid branch name. Use letters, numbers, "-", "_", "/" or "." only (no spaces) — e.g. "feature/login-fix".')
  }
  return n
}

const createBranch = async (dir, name, { checkoutNow = true } = {}) => {
  requireRepo(dir)
  const branch = validBranch(name)
  const info = await branches(dir)
  if (info.all.includes(branch)) throw new Error(`Branch "${branch}" already exists.`)
  if (!(await hasCommits(dir))) {
    // Unborn repo: just rename the branch HEAD points to
    fs.writeFileSync(path.join(dir, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`)
    return { name: branch, created: true, switched: true }
  }
  await git.branch({ fs, dir, ref: branch, checkout: !!checkoutNow })
  return { name: branch, created: true, switched: !!checkoutNow }
}

const checkoutBranch = async (dir, name) => {
  requireRepo(dir)
  const branch = String(name || '').trim()
  const info = await branches(dir)
  if (!info.all.includes(branch)) throw new Error(`Branch "${branch}" was not found. Available: ${info.all.join(', ')}`)
  if (branch === info.current) return { name: branch, switched: false, alreadyOn: true }
  try {
    await git.checkout({ fs, dir, ref: branch })
  } catch (e) {
    if (/CheckoutConflict|would be overwritten|local changes/i.test(`${e.code} ${e.message}`)) {
      throw new Error(`Switching to "${branch}" would overwrite uncommitted changes. Commit them first, then switch.`)
    }
    throw e
  }
  return { name: branch, switched: true }
}

const deleteBranch = async (dir, name) => {
  requireRepo(dir)
  const branch = String(name || '').trim()
  const info = await branches(dir)
  if (branch === info.current) throw new Error(`"${branch}" is the current branch — switch to another branch before deleting it.`)
  if (!info.all.includes(branch)) throw new Error(`Branch "${branch}" was not found.`)
  await git.deleteBranch({ fs, dir, ref: branch })
  return { name: branch, deleted: true }
}

// Merge `branch` INTO the current branch
const merge = async (dir, { branch, message, author = AUTHOR_FALLBACK } = {}) => {
  requireRepo(dir)
  const theirs = String(branch || '').trim()
  if (!theirs) throw new Error('Which branch should I merge? e.g. "merge feature/login into main".')
  const info = await branches(dir)
  const ours = info.current
  if (theirs === ours) throw new Error(`"${theirs}" is already the current branch.`)
  if (!info.all.includes(theirs)) throw new Error(`Branch "${theirs}" was not found. Available: ${info.all.join(', ')}`)
  const dirty = await status(dir)
  if (dirty.length) throw new Error(`You have ${dirty.length} uncommitted change(s). Commit or discard them first, then merge.`)
  try {
    const res = await git.merge({
      fs, dir, ours, theirs,
      author,
      message: message || `Merge branch '${theirs}' into ${ours}`,
      abortOnConflict: true,
      fastForwardOnly: false,
    })
    // isomorphic-git's merge moves HEAD/index but leaves the working tree untouched — sync it to the merged tree.
    if (!res.alreadyMerged) await git.checkout({ fs, dir, ref: ours, force: true })
    return { branch: theirs, into: ours, alreadyMerged: !!res.alreadyMerged, fastForward: !!res.fastForward, mergeCommit: !!res.mergeCommit, oid: res.oid }
  } catch (e) {
    if (e.code === 'MergeConflictError' || e.name === 'MergeConflictError') {
      const files = (e.data?.filepaths || []).slice(0, 8).join(', ')
      throw new Error(`Merge conflict in: ${files || 'some files'}. Nothing was merged — resolve it manually or rebase the branch.`)
    }
    throw e
  }
}

// ── GitHub REST helpers ────────────────────────────────────────────────────────
const slugifyRepoName = (s) => String(s || '').trim().toLowerCase()
  .replace(/[^a-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 100) || 'mernpilot-project'

const githubFetch = async (pathname, { method = 'GET', token, body } = {}) => {
  let res
  try {
    res = await fetch(`https://api.github.com${pathname}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'MERNPilot',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    })
  } catch (e) {
    const code = e?.cause?.code || e?.code || ''
    throw new Error(/ENOTFOUND|EAI_AGAIN/.test(code) ? 'Could not reach api.github.com (DNS failed). Check your internet/DNS connection and retry.' : 'Could not reach api.github.com — check your internet connection and retry.')
  }
  let data = null
  try { data = await res.json() } catch { /* empty body */ }
  return { status: res.status, ok: res.ok, data }
}

const githubError = (status, data) => {
  const raw = data?.errors?.[0]?.message || data?.message || ''
  if (status === 401) return 'GitHub rejected the token (401). Paste a valid Personal Access Token (classic with "repo" scope, or fine-grained with repository access).'
  if (status === 403) return /rate limit/i.test(raw) ? 'GitHub API rate limit reached. Wait a few minutes and try again.' : 'GitHub denied the request (403). The token needs "repo" scope (classic) or Administration + Contents: Read & write (fine-grained).'
  if (status === 422) {
    if (/already exists/i.test(raw)) return `A repository with that name already exists on your GitHub account. Choose a different name (or add the existing repo URL as a remote instead).`
    if (/name.*invalid|repository name/i.test(raw)) return 'GitHub says the repository name is invalid. Use letters, numbers, ".", "-" or "_".'
    return raw || 'GitHub could not create the repository (422).'
  }
  return raw || `GitHub API error (${status}).`
}

// Create a GitHub repository (empty, no auto-init) and return its clone URL
const createGitHubRepo = async (dir, { token, name, description = '', isPrivate = true } = {}) => {
  if (!token) throw new Error('A GitHub personal access token is required to create a repository.')
  const repoName = slugifyRepoName(name)
  const { status: code, ok, data } = await githubFetch('/user/repos', {
    method: 'POST', token,
    body: { name: repoName, description: String(description || '').slice(0, 300), private: !!isPrivate, auto_init: false },
  })
  if (!ok) throw new Error(githubError(code, data))
  return {
    name: data.name,
    fullName: data.full_name,
    htmlUrl: data.html_url,
    cloneUrl: data.clone_url,
    owner: data.owner?.login || null,
    private: !!data.private,
  }
}

// One-click "create GitHub repo & push": init (if needed) → commit → create repo → origin → push
const publishToGitHub = async (dir, { username, token, name, description = '', isPrivate = true, author = AUTHOR_FALLBACK, commitMessage } = {}) => {
  requireDir(dir)
  if (!token) throw new Error('A GitHub personal access token is required to create a repository.')
  const steps = []

  // 1. Make sure the token is valid before touching anything locally
  const me = await githubFetch('/user', { token })
  if (!me.ok) throw new Error(githubError(me.status, me.data))
  const login = me.data?.login || username || 'x-access-token'
  steps.push({ action: 'verify', ok: true, detail: `Signed in to GitHub as @${login}` })

  // 2. Local repo + first/pending commit
  const initRes = await init(dir)
  steps.push({ action: 'init', ok: true, detail: initRes.created ? 'Initialized a new git repository (main)' : `Repository already initialized on "${initRes.branch}"` })
  const branchInfo = await branches(dir)
  let commitInfo = null
  if (!(await hasCommits(dir))) {
    const msg = (commitMessage || '').trim() || 'Initial commit'
    commitInfo = await commitAll(dir, msg, author)
    steps.push({ action: 'commit', ok: true, detail: `Created commit ${commitInfo.oid.slice(0, 7)} — "${msg}"` })
  } else {
    const changed = await status(dir)
    if (changed.length) {
      const msg = (commitMessage || '').trim() || quickMessage(changed)
      commitInfo = await commitAll(dir, msg, author)
      steps.push({ action: 'commit', ok: true, detail: `Committed ${changed.length} pending change(s) — "${msg}"` })
    } else {
      steps.push({ action: 'commit', ok: true, detail: 'No pending changes to commit' })
    }
  }

  // 3. Create the repository on GitHub
  const repo = await createGitHubRepo(dir, { token, name: name || path.basename(dir), description, isPrivate })
  steps.push({ action: 'repo', ok: true, detail: `Created ${repo.private ? 'private' : 'public'} repo ${repo.fullName}` })

  // 4. origin remote + push
  const remotes = await listRemotes(dir)
  if (remotes.some(r => r.remote === 'origin' && r.url !== repo.cloneUrl)) {
    steps.push({ action: 'remote', ok: true, detail: `Replaced existing origin with ${repo.cloneUrl}` })
  }
  await addRemote(dir, { name: 'origin', url: repo.cloneUrl })
  if (!remotes.some(r => r.remote === 'origin' && r.url === repo.cloneUrl)) {
    steps.push({ action: 'remote', ok: true, detail: `origin → ${repo.cloneUrl}` })
  }

  const pushed = await push(dir, { remote: 'origin', ref: branchInfo.current, username: login, token })
  steps.push({ action: 'push', ok: true, detail: `Pushed "${pushed.branch}" to ${repo.fullName}` })

  return { ok: true, steps, repo, branch: pushed.branch }
}

// ── Plain-language git commands (English + Tamil/Tanglish wording) ────────────
const STOP = new Set(['create', 'new', 'make', 'start', 'pannu', 'pannunga', 'pannuda', 'podu', 'or', 'on', 'in', 'to', 'and', 'then', 'a', 'an', 'the', 'github', 'repo', 'repository', 'branch', 'please', 'my', 'me', 'for', 'from', 'with', 'into', 'ku', 'la', 'ai', 'andha', 'inda', 'git', 'pannitu', 'panniru', 'pannanum', 'venum', 'vendum', 'name', 'named', 'called'])
const cleanToken = (w) => String(w || '').replace(/^["'`(]+|["'`).,!?]+$/g, '')

const extractQuoted = (raw) => {
  const m = raw.match(/["'`]([^"'`]+)["'`]/)
  return m ? m[1].trim() : ''
}
const extractUrl = (raw) => {
  const m = raw.match(/(https?:\/\/[^\s'"]+|git@[^\s'"]+)/i)
  return m ? m[1] : ''
}
const afterKeyword = (raw, kw) => {
  const m = raw.match(new RegExp(`${kw}\\s*:?\\s+([A-Za-z0-9._/-]+)`, 'i'))
  return m ? cleanToken(m[1]) : ''
}

const pickName = (raw, reserved, opts = {}) => {
  const quoted = extractQuoted(raw)
  if (quoted && !/\s/.test(quoted)) return quoted
  if (opts.name) return opts.name
  const words = raw.split(/\s+/).map(cleanToken).filter(Boolean)
  const lower = words.map(w => w.toLowerCase())
  const isName = (w, l) => w && /^[A-Za-z0-9._/-]+$/.test(w) && !reserved.has(l) && !STOP.has(l) && l.length > 1
  for (let i = 0; i < words.length; i++) {
    if (reserved.has(lower[i])) {
      // the name usually comes right after the keyword: "branch login", "merge feature-x", "repo my-app"
      for (let j = i + 1; j < words.length; j++) {
        if (isName(words[j], lower[j])) return words[j]
        if (['into', 'to', 'ku', 'la', 'ai', 'and'].includes(lower[j])) break
      }
      // or right before: "login branch create pannu", "feature ne merge pannu"
      for (let j = i - 1; j >= 0; j--) {
        if (isName(words[j], lower[j])) return words[j]
      }
    }
  }
  // any leftover non-command word
  const leftover = words.find((w, i) => isName(w, lower[i]) && !/^(pannu|pannunga|pannuda|github|repo|repository|commit|push|pull|merge|branch|status|history|init|help)$/i.test(w))
  return leftover || ''
}

const extractCommitMessage = (raw) => {
  const q = extractQuoted(raw)
  if (q) return q
  const m = raw.match(/(?:-m|message|msg)\s*:?\s+(.+)$/i)
  if (m) return m[1].replace(/^["'`]|["'`]$/g, '').trim()
  // drop only the leading command verb ("commit", "git commit", "please commit", "record") — keep the rest of the words,
  // so the second "commit" in "commit pannu first commit" stays part of the message.
  const rest = raw
    .replace(/^\s*(?:please\s+|git\s+)*(?:commit|record)\b/i, ' ')
    .replace(/\b(pannu|pannunga|pannuda|pannitu|panniru|podu|and|then|push|please|my|save|the|changes|change|work|files|to|github|remote)\b/gi, ' ')
    .replace(/[.,!?]/g, ' ').replace(/\s+/g, ' ').trim()
  return rest.length >= 3 ? rest : ''
}

// Turn free text like "push pannu", "merge main", "new branch login create pannu", "commit pannitu push pannu"
// into { intent, ...args }. Pure + synchronous so it can be unit tested.
const parseCommand = (text, opts = {}) => {
  const raw = String(text || '').trim()
  const t = raw.toLowerCase()
  if (!raw) return { intent: 'unknown' }

  const has = (re) => re.test(t)

  // ---- create GitHub repo ----
  if (!has(/\bbranch\b/) && (has(/\b(create|new|make|start)\b.*\b(repo|repository)\b/) || has(/\b(repo|repository)\b.*\b(create|new|make|start)\b/) || has(/\b(?:github\s+)?(?:la\s+)?repo\s+(?:pannu|pannunga|podu)\b/))) {
    const name = extractQuoted(raw).replace(/\s+/g, '-') || pickName(raw, new Set(['repo', 'repository', 'create', 'new', 'make', 'start', 'github'])) || opts.repoName || ''
    return { intent: 'create_repo', name, private: !/\bpublic\b/i.test(t), description: '' }
  }
  // ---- init ----
  if (has(/\bgit\s+init\b/) || /^\s*init\b/.test(t) || has(/\b(initialize|initialise|start)\b.*\b(repo|git|repository)\b/) || has(/\bgit\b.*\bstart\b/)) return { intent: 'init' }

  // ---- remote add ----
  if ((has(/\bremote\s+add\b/) || has(/\badd\s+remote\b/) || has(/\bset\s+remote\b/)) && extractUrl(raw)) {
    return { intent: 'remote', url: extractUrl(raw), name: 'origin' }
  }
  // ---- merge (checked before branch words: "main branch merge pannu" merges main) ----
  if (has(/\bmerge\b/) || has(/\bserthu\b/)) {
    const after = afterKeyword(raw, 'merge')
    const stop = (w) => !w || STOP.has(w.toLowerCase()) || ['pannu', 'pannunga', 'pannuda', 'podu', 'branch', 'the'].includes(w.toLowerCase())
    const branch = extractQuoted(raw).replace(/\s+/g, '') || (!stop(after) ? after : '') ||
      pickName(raw.replace(/\binto\s+[A-Za-z0-9._/-]+/i, ' '), new Set(['merge', 'branch', 'pannu', 'pannunga', 'podu', 'the']))
    let into = afterKeyword(raw, 'into')
    if (stop(into) || /^(merge|pannu|ku|la)$/i.test(into)) into = ''
    return { intent: 'merge', branch: cleanToken(branch), into: into ? cleanToken(into) : '' }
  }
  // ---- branches ----
  if (has(/\bbranch\b/)) {
    const nonName = (w) => !w || STOP.has(w.toLowerCase()) || ['pannu', 'pannunga', 'pannuda', 'podu', 'panniru', 'pannanum', 'branch', 'switch', 'checkout', 'merge', 'list', 'show', 'enna', 'sollu', 'kaatu'].includes(w.toLowerCase())
    if (has(/\b(delete|remove|del|azhiku|azhi)\b/)) return { intent: 'branch_delete', name: pickName(raw, new Set(['branch', 'delete', 'remove', 'del', 'the'])) }
    if (has(/\b(new|create|make|add|puthu|pudhusa|start)\b/) || has(/\bbranch\s+[A-Za-z0-9._/-]+\s+(pannu|pannunga|start|podu)\b/) || has(/\bbranch\s+(pannu|pannunga|podu)\b/)) {
      return { intent: 'branch_create', name: pickName(raw, new Set(['branch', 'new', 'create', 'make', 'add', 'pannu', 'pannunga', 'podu', 'start'])) }
    }
    if (has(/\b(switch|checkout)\b/) || has(/\b(change|maathu|maatru|move|go)\b/)) {
      const after = afterKeyword(raw, '(?:switch\\s+to|switch|checkout)')
      const nm = extractQuoted(raw).replace(/\s+/g, '') || (!nonName(after) ? after : '') || pickName(raw, new Set(['branch', 'switch', 'checkout', 'change', 'to', 'ku']))
      return nm && !nonName(nm) ? { intent: 'branch_switch', name: nm } : { intent: 'branches' }
    }
    return { intent: 'branches' }
  }
  // ---- switch / checkout without the word "branch" ("switch main", "checkout feature-x") ----
  if (has(/\b(switch|checkout)\b/)) {
    const after = afterKeyword(raw, '(?:switch\\s+to|switch|checkout)')
    const nonName = (w) => !w || STOP.has(w.toLowerCase()) || ['pannu', 'pannunga', 'pannuda', 'podu', 'panniru', 'branch', 'switch', 'checkout', 'to', 'ku', 'la'].includes(w.toLowerCase())
    const nm = extractQuoted(raw).replace(/\s+/g, '') || (!nonName(after) ? after : '') || pickName(raw, new Set(['switch', 'checkout', 'to', 'ku']))
    return nm && !nonName(nm) ? { intent: 'branch_switch', name: nm } : { intent: 'branches' }
  }
  // ---- push / pull / sync ----
  const push = has(/\bpush\b/) || has(/\banupu\b/) || has(/\banuppu\b/) || has(/\bupload\b/) || has(/\bsync\b/) || has(/\bsend\b.*\b(github|remote|code)\b/) || has(/\bgithub\b.*\b(podu|podunga|anupu)\b/)
  const pull = has(/\bpull\b/) || has(/\bvaangu\b/) || has(/\bvangu\b/) || has(/\bdownload\b/) || has(/\bupdate\b.*\b(github|remote|code|repo)\b/) || has(/\bsync\b/)
  const commit = has(/\bcommit\b/) || has(/\bsave\b.*\b(changes|work|files|code)\b/) || has(/\brecord\b/)
  if (pull && push) return { intent: 'sync', message: extractCommitMessage(raw) }
  if (commit && push) return { intent: 'commit_push', message: extractCommitMessage(raw) }
  if (push) return { intent: 'push' }
  if (pull) return { intent: 'pull' }
  if (commit) return { intent: 'commit', message: extractCommitMessage(raw) }
  // ---- read-only ----
  if (has(/\bstatus\b/) || has(/\bwhat\b.*\bchang/) || has(/\benna\b.*\bchang/) || has(/\bchanges\b.*\b(enna|sollu|kaatu|katu|list)\b/) || has(/\bdiff\b/)) return { intent: 'status' }
  if (has(/\b(log|history)\b/) || has(/\bcommits?\b.*\b(list|kaatu|katu|show)\b/) || has(/\blast\b.*\bcommits?\b/)) return { intent: 'history' }
  if (has(/\bhelp\b/) || has(/\bcommands?\b/)) return { intent: 'help' }
  return { intent: 'unknown' }
}

const HELP_TEXT = 'Try: "push pannu" · "pull pannu" · "commit pannitu push pannu" · "merge main" · "new branch login create pannu" · "switch main" · "delete branch old-fix" · "status" · "history" · "create github repo my-app"'

const runCommand = async (dir, text, opts = {}) => {
  const author = opts.author || AUTHOR_FALLBACK
  const { username, token } = opts
  const cmd = parseCommand(text, opts)
  const steps = []
  const step = (action, detail, ok = true) => steps.push({ action, detail, ok })
  const needRepo = () => { if (!isRepo(dir)) throw new Error('This folder is not a git repository yet. Run "init" (or create a GitHub repo) first.') }
  const result = (message, extra = {}) => ({ intent: cmd.intent, ok: true, message, steps, ...extra })

  try {
    switch (cmd.intent) {
      case 'init': {
        const r = await init(dir)
        step('init', r.created ? 'Initialized a new git repository on branch "main"' : `Repository already initialized on "${r.branch}"`)
        if (r.gitignoreCreated) step('gitignore', 'Added a .gitignore (node_modules, .env, build output)')
        return result(r.created ? 'Git repository created. Ready to commit & push.' : 'Git repository already exists here.')
      }
      case 'remote': {
        needRepo()
        const r = await addRemote(dir, { name: cmd.name, url: cmd.url })
        step('remote', `${r.remote} → ${r.url}`)
        return result(`Remote "${r.remote}" set to ${r.url}`)
      }
      case 'branch_create': {
        needRepo()
        if (!cmd.name) throw new Error('Branch name is missing. Example: "new branch login-fix create pannu".')
        const r = await createBranch(dir, cmd.name, { checkoutNow: true })
        step('branch', `Created and switched to branch "${r.name}"`)
        return result(`Now on new branch "${r.name}".`, { branch: r.name })
      }
      case 'branch_switch': {
        needRepo()
        if (!cmd.name) throw new Error('Which branch? Example: "switch main".')
        const r = await checkoutBranch(dir, cmd.name)
        step('checkout', r.alreadyOn ? `Already on "${r.name}"` : `Switched to "${r.name}"`)
        return result(r.alreadyOn ? `Already on "${r.name}".` : `Switched to branch "${r.name}".`, { branch: r.name })
      }
      case 'branch_delete': {
        needRepo()
        if (!cmd.name) throw new Error('Which branch should I delete? Example: "delete branch old-fix".')
        const r = await deleteBranch(dir, cmd.name)
        step('branch', `Deleted branch "${r.name}"`)
        return result(`Deleted branch "${r.name}".`)
      }
      case 'branches': {
        needRepo()
        const b = await branches(dir)
        return result(`Branches: ${b.all.join(', ')} (current: ${b.current})`, { branches: b })
      }
      case 'merge': {
        needRepo()
        if (!cmd.branch) throw new Error('Which branch should I merge into the current branch? Example: "merge feature/login".')
        const info = await branches(dir)
        let current = info.current
        if (cmd.into && cmd.into !== current) {
          const sw = await checkoutBranch(dir, cmd.into)
          step('checkout', sw.alreadyOn ? `Already on "${cmd.into}"` : `Switched to "${cmd.into}"`)
          current = cmd.into
        }
        const r = await merge(dir, { branch: cmd.branch, author, message: cmd.message })
        step('merge', r.alreadyMerged ? `"${r.branch}" was already merged into "${r.into}"` : r.fastForward ? `Fast-forward merged "${r.branch}" into "${r.into}"` : `Merged "${r.branch}" into "${r.into}" (merge commit ${String(r.oid || '').slice(0, 7)})`)
        return result(r.alreadyMerged ? `"${r.branch}" is already part of "${r.into}" — nothing to merge.` : `Merged "${r.branch}" into "${r.into}".`, { branch: current })
      }
      case 'commit':
      case 'commit_push': {
        needRepo()
        const changed = await status(dir)
        if (!changed.length) { step('commit', 'Nothing to commit — working tree is clean'); if (cmd.intent === 'commit') return result('Nothing to commit — working tree is clean.') }
        else {
          let msg = (cmd.message || '').trim()
          if (!msg) {
            try { msg = await generateCommitMessage(dir); step('ai', `AI commit message: "${msg}"`) }
            catch { msg = quickMessage(changed); step('ai', `Used default commit message: "${msg}"`) }
          }
          const r = await commitAll(dir, msg, author)
          step('commit', `Committed ${changed.length} file(s) as ${r.oid.slice(0, 7)} — "${r.message}"`)
        }
        if (cmd.intent === 'commit') return result('Committed your changes.')
        if (!token) throw new Error('Committed locally, but pushing needs a GitHub token. Add credentials, then say "push pannu".')
        const p = await push(dir, { username, token })
        step('push', `Pushed "${p.branch}" to ${p.remote}`)
        return result(`Committed and pushed to ${p.remote}/${p.branch}.`)
      }
      case 'push': {
        needRepo()
        if (!token) throw new Error('Pushing needs your GitHub username + Personal Access Token. Add them in the credentials box first.')
        const p = await push(dir, { username, token })
        step('push', `Pushed "${p.branch}" to ${p.remote}`)
        return result(`Pushed "${p.branch}" to ${p.remote}.`)
      }
      case 'pull': {
        needRepo()
        if (!token) throw new Error('Pulling needs your GitHub username + Personal Access Token. Add them in the credentials box first.')
        const p = await pull(dir, { username, token, authorName: author.name, authorEmail: author.email })
        step('pull', `Pulled "${p.branch}" from ${p.remote}`)
        return result(`Pulled latest changes into "${p.branch}".`, { changed: true })
      }
      case 'sync': {
        needRepo()
        if (!token) throw new Error('Sync needs your GitHub username + Personal Access Token. Add them in the credentials box first.')
        const p = await pull(dir, { username, token, authorName: author.name, authorEmail: author.email })
        step('pull', `Pulled "${p.branch}" from ${p.remote}`)
        const changed = await status(dir)
        if (changed.length) {
          let msg = (cmd.message || '').trim()
          if (!msg) { try { msg = await generateCommitMessage(dir) } catch { msg = quickMessage(changed) } }
          const c = await commitAll(dir, msg, author)
          step('commit', `Committed ${changed.length} file(s) — "${c.message}"`)
        }
        const pushed = await push(dir, { username, token })
        step('push', `Pushed "${pushed.branch}" to ${pushed.remote}`)
        return result(`Synced with ${pushed.remote}/${pushed.branch}.`, { changed: true })
      }
      case 'create_repo': {
        const res = await publishToGitHub(dir, { username, token, name: cmd.name || opts.repoName, description: opts.description || '', isPrivate: cmd.private !== false && opts.isPrivate !== false, author })
        steps.push(...res.steps)
        return result(`GitHub repo ${res.repo.fullName} created and "${res.branch}" pushed. ${res.repo.htmlUrl}`, { repo: res.repo, branch: res.branch, changed: true })
      }
      case 'status': {
        needRepo()
        const st = await status(dir)
        const b = await branches(dir)
        step('status', st.length ? `${st.length} changed file(s) on "${b.current}"` : `Working tree clean on "${b.current}"`)
        if (!st.length) return result(`Working tree clean on "${b.current}".`, { changed: true })
        return result(`You have ${st.length} changed file(s) on "${b.current}": ${st.slice(0, 8).map(f => f.filepath).join(', ')}${st.length > 8 ? '…' : ''}`, { changed: true })
      }
      case 'history': {
        needRepo()
        const commits = await log(dir, 10)
        step('history', commits.length ? `Last ${commits.length} commit(s)` : 'No commits yet')
        return result(commits.length ? commits.slice(0, 5).map(c => `${c.oid.slice(0, 7)} ${c.message}`).join(' · ') : 'No commits yet.', { changed: true })
      }
      case 'help':
        return result(HELP_TEXT)
      default:
        throw new Error(`I didn't understand "${String(text).slice(0, 60)}". ${HELP_TEXT}`)
    }
  } catch (e) {
    e.steps = steps
    e.intent = cmd.intent
    throw e
  }
}

module.exports = {
  isRepo, init, log, branches, status, diffFile, stage, commit, commitAll, generateCommitMessage, quickMessage,
  listRemotes, addRemote, push, pull, createBranch, checkoutBranch, deleteBranch, merge,
  slugifyRepoName, createGitHubRepo, publishToGitHub, parseCommand, runCommand,
  validBranch, cleanRemoteUrl, HELP_TEXT, GITIGNORE, AUTHOR_FALLBACK,
}
