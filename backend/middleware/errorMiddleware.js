const errorHandler = (error, req, res, next) => {
  let status  = error.statusCode || 500
  let message = error.message    || 'Server error'

  if (error.name === 'CastError')        { status = 404; message = 'Resource not found — invalid ID.' }
  if (error.code === 11000)              { status = 400; message = `${Object.keys(error.keyValue)[0]} already exists.` }
  if (error.name === 'ValidationError')  { status = 400; message = Object.values(error.errors).map(e => e.message).join('. ') }

  console.error(`❌ ${status}: ${message}`)
  res.status(status).json({ success: false, message })
}

const notFound = (req, res) => res.status(404).json({ success: false, message: `Route not found: ${req.originalUrl}` })

module.exports = { errorHandler, notFound }
