const router = require('express').Router()
const { getAll, getOne, create, generate, update, remove } = require('../controllers/projectController')
const { getScripts } = require('../controllers/projectScripts')
const { protect } = require('../middleware/authMiddleware')

router.use(protect)
router.get('/',         getAll)
router.get('/:id/scripts', getScripts)
router.get('/:id',      getOne)
router.post('/',        create)
router.post('/generate', generate)
router.patch('/:id',    update)
router.delete('/:id',   remove)

module.exports = router
