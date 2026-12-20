const User     = require('../models/User')
const generate = require('../utils/token')
const { ok, err } = require('../utils/response')

// POST /api/auth/register
const register = async (req, res) => {
  try {
    const { name, email, password, role } = req.body
    if (!name || !email || !password) return err(res, 400, 'Name, email and password are required.')
    if (password.length < 6) return err(res, 400, 'Password must be at least 6 characters.')

    const exists = await User.findOne({ email: email.toLowerCase() })
    if (exists) return err(res, 409, 'Email already registered.')

    const user  = await User.create({ name, email, role: role || 'developer', password })
    const token = generate(user._id)
    return ok(res, 201, 'Account created!', {
      token,
      user: { _id: user._id, name: user.name, email: user.email, role: user.role }
    })
  } catch (e) { return err(res, 500, e.message || 'Registration failed.') }
}

// POST /api/auth/login
const login = async (req, res) => {
  try {
    const { email, password } = req.body
    if (!email || !password) return err(res, 400, 'Email and password are required.')

    const user = await User.findOne({ email: email.toLowerCase() }).select('+password')
    if (!user || !(await user.matchPassword(password)))
      return err(res, 401, 'Invalid email or password.')

    const token = generate(user._id)
    return ok(res, 200, 'Login successful.', {
      token,
      user: { _id: user._id, name: user.name, email: user.email, role: user.role }
    })
  } catch (e) { return err(res, 500, e.message || 'Login failed.') }
}

// GET /api/auth/me
const getMe = async (req, res) => {
  try {
    return ok(res, 200, 'User profile.', req.user)
  } catch (e) { return err(res, 500, 'Failed to get profile.') }
}

module.exports = { register, login, getMe }
