// Tests for controllers/authController.js — mocks the User model and JWT
// generator so these run instantly with no MongoDB connection required.
// Covers the validation branches that are easy to accidentally break
// (missing fields, short password, duplicate email, wrong password).

jest.mock('../models/User')
jest.mock('../utils/token', () => jest.fn(() => 'fake-jwt-token'))

const User = require('../models/User')
const { register, login } = require('../controllers/authController')

function mockRes() {
  const res = {}
  res.status = jest.fn().mockReturnValue(res)
  res.json = jest.fn().mockReturnValue(res)
  return res
}

describe('register', () => {
  test('rejects when name/email/password missing', async () => {
    const req = { body: { email: 'a@a.com' } }
    const res = mockRes()
    await register(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json.mock.calls[0][0].message).toMatch(/required/i)
  })

  test('rejects password under 6 characters', async () => {
    const req = { body: { name: 'A', email: 'a@a.com', password: '123' } }
    const res = mockRes()
    await register(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json.mock.calls[0][0].message).toMatch(/6 characters/i)
  })

  test('rejects duplicate email', async () => {
    User.findOne.mockResolvedValue({ _id: 'existing-user' })
    const req = { body: { name: 'A', email: 'dup@a.com', password: '123456' } }
    const res = mockRes()
    await register(req, res)
    expect(res.status).toHaveBeenCalledWith(409) // 409 Conflict is the correct status; the controller already returns it
    expect(res.json.mock.calls[0][0].message).toMatch(/already registered/i)
  })

  test('creates the user and returns a token on success', async () => {
    User.findOne.mockResolvedValue(null)
    User.create.mockResolvedValue({ _id: 'u1', name: 'A', email: 'a@a.com', role: 'developer' })
    const req = { body: { name: 'A', email: 'a@a.com', password: '123456' } }
    const res = mockRes()
    await register(req, res)
    expect(res.status).toHaveBeenCalledWith(201)
    expect(res.json.mock.calls[0][0].data.token).toBe('fake-jwt-token')
  })
})

describe('login', () => {
  test('rejects missing email/password', async () => {
    const req = { body: {} }
    const res = mockRes()
    await login(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
  })

  test('rejects when user does not exist', async () => {
    User.findOne.mockReturnValue({ select: jest.fn().mockResolvedValue(null) })
    const req = { body: { email: 'nope@a.com', password: '123456' } }
    const res = mockRes()
    await login(req, res)
    expect(res.status).toHaveBeenCalledWith(401)
  })

  test('rejects when password does not match', async () => {
    const fakeUser = { matchPassword: jest.fn().mockResolvedValue(false) }
    User.findOne.mockReturnValue({ select: jest.fn().mockResolvedValue(fakeUser) })
    const req = { body: { email: 'a@a.com', password: 'wrongpass' } }
    const res = mockRes()
    await login(req, res)
    expect(res.status).toHaveBeenCalledWith(401)
  })

  test('logs in successfully with correct credentials', async () => {
    const fakeUser = { _id: 'u1', name: 'A', email: 'a@a.com', role: 'developer', matchPassword: jest.fn().mockResolvedValue(true) }
    User.findOne.mockReturnValue({ select: jest.fn().mockResolvedValue(fakeUser) })
    const req = { body: { email: 'a@a.com', password: 'correctpass' } }
    const res = mockRes()
    await login(req, res)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json.mock.calls[0][0].data.token).toBe('fake-jwt-token')
  })
})
