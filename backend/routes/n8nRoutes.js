const router = require('express').Router()
const { protect } = require('../middleware/authMiddleware')
const c = require('../controllers/n8nController')
router.post('/inbound/run',            c.inboundRun)          // secret-protected, called by n8n
router.use(protect)
router.get('/status',                  c.status)
router.get('/templates',               c.listTemplates)
router.get('/workflows',               c.workflows)
router.post('/templates/:id/import',   c.importTemplate)
router.post('/trigger',                c.trigger)
module.exports = router
