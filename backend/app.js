const express = require('express')
const cors    = require('cors')
const { errorHandler, notFound } = require('./middleware/errorMiddleware')

const app = express()

const origins = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(',')
app.use(cors({
  origin: (origin, cb) => (!origin || origins.includes(origin)) ? cb(null, true) : cb(new Error('CORS blocked')),
  methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization'],
  credentials: true,
}))

app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true }))

app.get('/', (req, res) => res.json({
  success: true,
  message: '⚡ MERNPilot AI Backend — Phase 4',
  endpoints: { auth: '/api/auth', projects: '/api/projects', files: '/api/files', ai: '/api/ai', mongo: '/api/mongo', pro: '/api/pro', git: '/api/git', tasks: '/api/tasks', learn: '/api/learn', team: '/api/team', copilot: '/api/copilot', n8n: '/api/n8n' }
}))

app.use('/api/auth',     require('./routes/authRoutes'))
app.use('/api/projects', require('./routes/projectRoutes'))
app.use('/api/files',    require('./routes/fileRoutes'))
app.use('/api/ai',       require('./routes/aiRoutes'))
app.use('/api/mongo',    require('./routes/mongoRoutes'))
app.use('/api/pro',      require('./routes/proRoutes'))
app.use('/api/git',      require('./routes/gitRoutes'))
app.use('/api/ai/agent', require('./routes/agentRoutes'))
app.use('/api/tasks',    require('./routes/taskRoutes'))
app.use('/api/learn',    require('./routes/learnRoutes'))
app.use('/api/team',     require('./routes/teamRoutes'))
app.use('/api/copilot',  require('./routes/copilotRoutes'))
app.use('/api/n8n',      require('./routes/n8nRoutes'))
app.use(notFound)
app.use(errorHandler)

module.exports = app
