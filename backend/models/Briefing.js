// models/Briefing.js — cached "new joiner" briefing per project
const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  project:     { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, unique: true },
  markdown:    { type: String, default: '' },
  filesCount:  { type: Number, default: 0 },
  generatedAt: { type: Date, default: Date.now },
}, { timestamps: true })
module.exports = mongoose.model('Briefing', schema)
