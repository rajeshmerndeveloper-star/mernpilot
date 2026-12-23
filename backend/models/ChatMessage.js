// models/ChatMessage.js — stores AI chat history per project
const mongoose = require('mongoose')

const chatMessageSchema = new mongoose.Schema({
  project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
  role:    { type: String, enum: ['user','assistant'], required: true },
  content: { type: String, required: true },
  files:   { type: Array, default: [] }, // relevant files used
}, { timestamps: true })

module.exports = mongoose.model('ChatMessage', chatMessageSchema)
