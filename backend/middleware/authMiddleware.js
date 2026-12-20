const jwt  = require('jsonwebtoken')
const User = require('../models/User')
const { err } = require('../utils/response')

const protect = async (req, res, next) => {
  const token = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.split(' ')[1] : null

  if (!token) return err(res, 401, 'No token. Please login.')

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET)
    req.user = await User.findById(decoded.id).select('-password')
    if (!req.user) return err(res, 401, 'User not found.')
    next()
  } catch (e) {
    if (e.name === 'TokenExpiredError') return err(res, 401, 'Token expired. Please login again.')
    return err(res, 401, 'Invalid token.')
  }
}

module.exports = { protect }
