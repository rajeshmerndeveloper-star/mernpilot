// models/ScanResult.js — stores project scan results
const mongoose = require('mongoose')

const scanResultSchema = new mongoose.Schema({
  project:   { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, unique: true },
  files:     { type: Array, default: [] },
  graph:     { type: Object, default: {} },
  summary:   { type: Object, default: {} },
  scannedAt: { type: Date, default: Date.now },
}, { timestamps: true })

module.exports = mongoose.model('ScanResult', scanResultSchema)
