const router = require('express').Router()
const {
  getInfo, updateInfo,
  getCollections, getDocuments, updateDocument, deleteDocument,
} = require('../controllers/mongoController')
const { protect } = require('../middleware/authMiddleware')

router.use(protect)
router.get('/info',                            getInfo)
router.put('/info',                             updateInfo)
router.get('/collections',                      getCollections)
router.get('/documents/:collection',            getDocuments)
router.put('/documents/:collection/:id',        updateDocument)
router.delete('/documents/:collection/:id',     deleteDocument)

module.exports = router
