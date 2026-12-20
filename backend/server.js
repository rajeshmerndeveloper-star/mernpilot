require('dotenv').config()
const app       = require('./app')
const connectDB = require('./config/db')
const { attachTerminalSocket } = require('./ws/terminalSocket')
const http = require('http')

const PORT = process.env.PORT || 5000

connectDB().then(() => {
  const server = http.createServer(app)
attachTerminalSocket(server)
  server.listen(PORT, () => {
    console.log('══════════════════════════════════════')
    console.log('⚡ MERNPilot AI Backend')
    console.log(`🚀 Running on http://localhost:${PORT}`)
    console.log(`🖥  Terminal WebSocket on ws://localhost:${PORT}/ws/terminal`)
    console.log('══════════════════════════════════════')
  })
}).catch(err => {
  console.error('❌ MongoDB connection failed:', err.message)
  process.exit(1)
})
