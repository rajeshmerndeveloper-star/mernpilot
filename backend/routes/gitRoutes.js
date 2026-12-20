const router = require('express').Router()
const {
  getLog, getStatus, getDiff, initRepo, stageFiles, commitFiles, suggestMessage,
  getRemotes, setRemote, pushRepo, pullRepo, branchAction, mergeBranch, createRepo, runCommand,
} = require('../controllers/gitController')
const { protect } = require('../middleware/authMiddleware')

router.use(protect)
router.get('/log/:projectId',              getLog)
router.get('/status/:projectId',           getStatus)
router.get('/diff/:projectId',             getDiff)
router.post('/init',                       initRepo)
router.post('/stage',                      stageFiles)
router.post('/commit',                     commitFiles)
router.get('/suggest-message/:projectId',  suggestMessage)
router.get('/remotes/:projectId',          getRemotes)
router.post('/remote',                     setRemote)
router.post('/push',                       pushRepo)
router.post('/pull',                       pullRepo)
router.post('/branch',                     branchAction)
router.post('/merge',                      mergeBranch)
router.post('/create-repo',                createRepo)
router.post('/command',                    runCommand)

module.exports = router
