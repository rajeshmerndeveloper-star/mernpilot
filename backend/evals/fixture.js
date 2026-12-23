// evals/fixture.js — a small but realistic MERN project written to a temp dir, used by every eval case.
const fs = require('fs'), os = require('os'), path = require('path')
const w = (root, rel, txt) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt) }

const build = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-eval-'))
  w(root, 'backend/package.json', JSON.stringify({ name: 'shop-api', scripts: { start: 'node server.js' }, dependencies: { express: '^4', mongoose: '^8', jsonwebtoken: '^9', zod: '^3' } }))
  w(root, 'backend/server.js', `const express = require('express')
const app = express()
app.use(express.json())
app.use('/api/auth', require('./routes/authRoutes'))
app.use('/api/users', require('./routes/userRoutes'))
app.use('/api/orders', require('./routes/orderRoutes'))
app.use('/api/products', require('./routes/productRoutes'))
app.listen(process.env.PORT || 5000)
`)
  w(root, 'backend/utils/response.js', `exports.ok = (res, code, message, data) => res.status(code).json({ success: true, message, data })
exports.err = (res, code, message) => res.status(code).json({ success: false, message })
`)
  w(root, 'backend/middleware/auth.js', `const jwt = require('jsonwebtoken')
const User = require('../models/User')
exports.protect = async (req, res, next) => {
  const h = req.headers.authorization || ''
  if (!h.startsWith('Bearer ')) return res.status(401).json({ success: false, message: 'No token' })
  try { const d = jwt.verify(h.slice(7), process.env.JWT_SECRET); req.user = await User.findById(d.id); next() }
  catch { return res.status(401).json({ success: false, message: 'Bad token' }) }
}
`)
  w(root, 'backend/models/User.js', `const mongoose = require('mongoose')
const s = new mongoose.Schema({ name: String, email: { type: String, unique: true }, password: String, role: { type: String, default: 'user' } })
module.exports = mongoose.model('User', s)
`)
  w(root, 'backend/models/Order.js', `const mongoose = require('mongoose')
const s = new mongoose.Schema({ owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, items: [{ product: String, qty: Number, price: Number }], total: Number, status: { type: String, default: 'pending' } }, { timestamps: true })
module.exports = mongoose.model('Order', s)
`)
  w(root, 'backend/models/Product.js', `const mongoose = require('mongoose')
const s = new mongoose.Schema({ title: String, price: Number, stock: Number, category: String })
module.exports = mongoose.model('Product', s)
`)
  w(root, 'backend/controllers/authController.js', `const jwt = require('jsonwebtoken')
const { z } = require('zod')
const User = require('../models/User')
const { ok, err } = require('../utils/response')
const credentials = z.object({ email: z.string().email(), password: z.string().min(6) })
const register = async (req, res) => {
  try {
    const p = credentials.safeParse(req.body)
    if (!p.success) return err(res, 400, 'Invalid input')
    const u = await User.create(p.data)
    return ok(res, 201, 'Registered', { id: u._id })
  } catch (e) { return err(res, 500, e.message) }
}
const login = async (req, res) => {
  try {
    const u = await User.findOne({ email: req.body.email })
    if (!u || u.password !== req.body.password) return err(res, 401, 'Invalid credentials')
    return ok(res, 200, 'Logged in', { token: jwt.sign({ id: u._id }, process.env.JWT_SECRET) })
  } catch (e) { return err(res, 500, e.message) }
}
module.exports = { register, login }
`)
  w(root, 'backend/controllers/userController.js', `const User = require('../models/User')
const { ok, err } = require('../utils/response')
const listUsers = async (req, res) => {
  try { return ok(res, 200, 'ok', await User.find().select('-password')) } catch (e) { return err(res, 500, e.message) }
}
const getUser = async (req, res) => {
  try {
    const u = await User.findById(req.params.id).select('-password')
    if (!u) return err(res, 404, 'Not found')
    return ok(res, 200, 'ok', u)
  } catch (e) { return err(res, 500, e.message) }
}
module.exports = { listUsers, getUser }
`)
  w(root, 'backend/controllers/orderController.js', `const Order = require('../models/Order')
const Product = require('../models/Product')
const { ok, err } = require('../utils/response')
const createOrder = async (req, res) => {
  try {
    let total = 0
    for (const i of req.body.items || []) { const p = await Product.findById(i.product); total += p.price * i.qty }
    const o = await Order.create({ owner: req.user._id, items: req.body.items, total })
    return ok(res, 201, 'Order placed', o)
  } catch (e) { return err(res, 500, e.message) }
}
const myOrders = async (req, res) => {
  try { return ok(res, 200, 'ok', await Order.find({ owner: req.user._id })) } catch (e) { return err(res, 500, e.message) }
}
module.exports = { createOrder, myOrders }
`)
  w(root, 'backend/controllers/productController.js', `const Product = require('../models/Product')
const { ok, err } = require('../utils/response')
const listProducts = async (req, res) => {
  try { return ok(res, 200, 'ok', await Product.find()) } catch (e) { return err(res, 500, e.message) }
}
const createProduct = async (req, res) => {
  try { return ok(res, 201, 'created', await Product.create(req.body)) } catch (e) { return err(res, 500, e.message) }
}
module.exports = { listProducts, createProduct }
`)
  w(root, 'backend/routes/authRoutes.js', `const router = require('express').Router()
const { register, login } = require('../controllers/authController')
router.post('/register', register)
router.post('/login', login)
module.exports = router
`)
  w(root, 'backend/routes/userRoutes.js', `const router = require('express').Router()
const { protect } = require('../middleware/auth')
const { listUsers, getUser } = require('../controllers/userController')
router.use(protect)
router.get('/', listUsers)
router.get('/:id', getUser)
module.exports = router
`)
  w(root, 'backend/routes/orderRoutes.js', `const router = require('express').Router()
const { protect } = require('../middleware/auth')
const { createOrder, myOrders } = require('../controllers/orderController')
router.use(protect)
router.post('/', createOrder)
router.get('/', myOrders)
module.exports = router
`)
  w(root, 'backend/routes/productRoutes.js', `const router = require('express').Router()
const { listProducts, createProduct } = require('../controllers/productController')
router.get('/', listProducts)
router.post('/', createProduct)
module.exports = router
`)
  w(root, 'frontend/package.json', JSON.stringify({ name: 'shop-web', scripts: { dev: 'vite', build: 'vite build' }, dependencies: { react: '^18.2.0', axios: '^1', 'react-router-dom': '^6' } }))
  w(root, 'frontend/src/services/api.js', `import axios from 'axios'
const api = axios.create({ baseURL: '/api' })
api.interceptors.request.use(c => { const t = localStorage.getItem('token'); if (t) c.headers.Authorization = 'Bearer ' + t; return c })
export default api
`)
  w(root, 'frontend/src/components/Navbar.jsx', `import { NavLink } from 'react-router-dom'
import './Navbar.css'
export default function Navbar() {
  return <nav className="navbar"><NavLink to="/products">Products</NavLink><NavLink to="/orders">Orders</NavLink></nav>
}
`)
  w(root, 'frontend/src/pages/Login.jsx', `import { useState } from 'react'
import api from '../services/api'
export default function Login() {
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [error, setError] = useState('')
  const submit = async (e) => { e.preventDefault(); try { const { data } = await api.post('/auth/login', { email, password }); localStorage.setItem('token', data.data.token) } catch { setError('Login failed') } }
  return <form onSubmit={submit}><input value={email} onChange={e => setEmail(e.target.value)} /><input type="password" value={password} onChange={e => setPassword(e.target.value)} />{error && <p>{error}</p>}<button>Login</button></form>
}
`)
  w(root, 'frontend/src/pages/Products.jsx', `import { useEffect, useState } from 'react'
import api from '../services/api'
export default function Products() {
  const [items, setItems] = useState([])
  useEffect(() => { api.get('/products').then(r => setItems(r.data.data)) }, [])
  return <ul>{items.map(p => <li key={p._id}>{p.title} - {p.price}</li>)}</ul>
}
`)
  w(root, 'frontend/src/pages/Orders.jsx', `import { useEffect, useState } from 'react'
import api from '../services/api'
export default function Orders() {
  const [orders, setOrders] = useState([])
  useEffect(() => { api.get('/orders').then(r => setOrders(r.data.data)) }, [])
  const total = orders.reduce((a, o) => a + o.total, 0)
  return <div><h2>My orders</h2><p>Total spent: {total}</p>{orders.map(o => <div key={o._id}>{o.status} {o.total}</div>)}</div>
}
`)
  return root
}
module.exports = { build }
