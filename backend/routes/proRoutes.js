const router = require('express').Router()
const { securityScan, performanceScan } = require('../controllers/proController')
const { protect } = require('../middleware/authMiddleware')

router.use(protect)
router.get('/security/:projectId',    securityScan)
router.get('/performance/:projectId', performanceScan)

module.exports = router
