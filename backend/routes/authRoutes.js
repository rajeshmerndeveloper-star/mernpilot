const router = require('express').Router()
const { login, register, getMe } = require('../controllers/authController')
const { protect } = require('../middleware/authMiddleware')
let authLimiter = (req,res,next) => next()
try {
  const rateLimit = require('express-rate-limit')
  authLimiter = rateLimit({ windowMs:15*60*1000, max:20, message:{success:false,message:'Too many attempts'} })
} catch { console.warn('[Auth] express-rate-limit not installed') }
router.post('/register', authLimiter, register)
router.post('/login',    authLimiter, login)
// JWTs are stateless: logout is client-side; this endpoint just lets the UI call it without a 404
router.post('/logout',  protect,     (req, res) => res.json({ success: true, message: 'Logged out' }))
router.get('/me',        protect,     getMe)
module.exports = router
