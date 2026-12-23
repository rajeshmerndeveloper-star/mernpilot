const mongoose = require('mongoose')

const projectSchema = new mongoose.Schema({
  name:        { type: String, required: true, trim: true },
  path:        { type: String, required: true, trim: true },
  description: { type: String, default: '' },
  owner:       { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

  // ── Per-project MongoDB isolation ──────────────────────────────────────
  // Every project gets its OWN database name so the MongoDB tab always shows
  // THAT project's data — never MERNPilot's own app database.
  // Default: same cluster as MERNPilot (MONGO_URI host), different db name.
  // Advanced: user can point `mongoUri` at a totally different cluster/URI
  // if their project's backend already uses its own MongoDB connection.
  dbName:      { type: String, required: true, trim: true },
  mongoUri:    { type: String, default: '', trim: true }, // optional override, full connection string
  mongoSource: { type: String, enum: ['auto', 'mernpilot'], default: 'auto' }, // auto = use the project's own .env when found
  mongoAllowWrite: { type: Boolean, default: false }, // edits/deletes on a REAL database must be switched on explicitly

  // ── AI-generated scaffold metadata ─────────────────────────────────────
  generatedByAI:    { type: Boolean, default: false },
  generationPrompt: { type: String, default: '' },
}, { timestamps: true })

module.exports = mongoose.model('Project', projectSchema)
