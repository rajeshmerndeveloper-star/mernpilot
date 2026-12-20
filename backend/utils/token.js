const jwt = require('jsonwebtoken')
const generate = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRE || '7d' })
module.exports = generate
