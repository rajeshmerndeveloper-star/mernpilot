// models/Embedding.js — stores one vector per project file for RAG retrieval
const mongoose = require('mongoose')

const embeddingSchema = new mongoose.Schema({
  project:   { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
  filePath:  { type: String, required: true },
  fileName:  { type: String, required: true },
  fileType:  { type: String, default: 'unknown' },
  vector:    { type: [Number], required: true },
  textHash:  { type: String, default: '' },   // skip re-embedding when file summary is unchanged
  indexedAt: { type: Date, default: Date.now },
}, { timestamps: true })

embeddingSchema.index({ project: 1, filePath: 1 }, { unique: true })

module.exports = mongoose.model('Embedding', embeddingSchema)
