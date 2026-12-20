// models/Task.js — one office task moving through the 6-role pipeline
const mongoose = require('mongoose')

const taskSchema = new mongoose.Schema({
  owner:       { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  project:     { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
  title:       { type: String, default: '' },
  description: { type: String, required: true },
  writeTests:  { type: Boolean, default: false },
  junior:      { type: Boolean, default: false },        // Junior mode: comprehension check before the diff can be approved
  check:       { type: Object, default: null },          // { questions:[{question,options,answer,why}], attempts, score, passed, lastResult }
  officeMode:  { type: Boolean, default: false },       // was Office Mode on when the task started
  status:      { type: String, enum: ['running', 'awaiting_approval', 'done', 'failed', 'cancelled'], default: 'running' },
  stage:       { type: String, default: 'analyst' },     // analyst|architect|developer|reviewer|tester|lead|done
  stages:      { type: Object, default: {} },            // { analyst:{status,output,ms,runs}, ... }
  feedback:    { type: Object, default: {} },            // { analyst:[..], architect:[..], developer:[..] }
  filesPlan:   { type: [String], default: [] },
  changes:     { type: Array, default: [] },             // [{rel, abs, isNew, original, proposed, patch}]
  applied:     { type: Boolean, default: false },
  rolledBack:  { type: Boolean, default: false },
  testRuns:    { type: Array, default: [] },             // [{attempt, passed, checks:[{name,passed,output}], ms}]
  testsPassed: { type: Boolean, default: null },
  summary:     { type: String, default: '' },
  error:       { type: String, default: '' },
  log:         { type: Array, default: [] },
}, { timestamps: true, minimize: false })

module.exports = mongoose.model('Task', taskSchema)
