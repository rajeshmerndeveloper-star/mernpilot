// Learn mode: real scanner + a small fake MERN project; AI is scripted.
const fs = require('fs'), os = require('os'), path = require('path')
const scanner = require('../services/scanner')
const learn = require('../services/learn')

const w = (root, rel, txt) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt) }

const makeProject = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-'))
  w(root, 'backend/package.json', JSON.stringify({ dependencies: { express: '4', mongoose: '8', jsonwebtoken: '9' }, scripts: { dev: 'nodemon server.js', test: 'jest' } }))
  w(root, 'backend/app.js', "const express=require('express')\nconst app=express()\nconst authRoutes=require('./routes/authRoutes')\napp.use('/api/auth', authRoutes)\napp.use('/api/orders', require('./routes/orderRoutes'))\nmodule.exports=app\n")
  w(root, 'backend/server.js', "const app=require('./app')\napp.listen(5000)\n")
  w(root, 'backend/middleware/authMiddleware.js', "exports.protect=(req,res,next)=>next()\n")
  w(root, 'backend/routes/authRoutes.js', "const router=require('express').Router()\nconst {login,register}=require('../controllers/authController')\nrouter.post('/login',login)\nrouter.post('/register',register)\nmodule.exports=router\n")
  w(root, 'backend/routes/orderRoutes.js', "const router=require('express').Router()\nconst {protect}=require('../middleware/authMiddleware')\nconst {createOrder}=require('../controllers/orderController')\nrouter.post('/',protect,createOrder)\nmodule.exports=router\n")
  w(root, 'backend/controllers/authController.js', "const User=require('../models/User')\nexports.login=async(req,res)=>{ const u=await User.findOne({email:req.body.email}); res.json({u}) }\nexports.register=async(req,res)=>{ res.json({}) }\n")
  w(root, 'backend/controllers/orderController.js', "const Order=require('../models/Order')\nexports.createOrder=async(req,res)=>{ res.json(await Order.create(req.body)) }\n")
  w(root, 'backend/models/User.js', "const mongoose=require('mongoose')\nconst s=new mongoose.Schema({ email:{type:String}, password:{type:String} })\nmodule.exports=mongoose.model('User',s)\n")
  w(root, 'backend/models/Order.js', "const mongoose=require('mongoose')\nconst s=new mongoose.Schema({ total:{type:Number}, status:{type:String} })\nmodule.exports=mongoose.model('Order',s)\n")
  w(root, 'frontend/package.json', JSON.stringify({ dependencies: { react: '18', axios: '1' } }))
  w(root, 'frontend/src/pages/Login.jsx', "import api from '../services/api'\nexport default function Login(){ const go=()=>api.post('/auth/login',{}); return null }\n")
  w(root, 'frontend/src/pages/Checkout.jsx', "import axios from 'axios'\nexport default function Checkout(){ const pay=()=>axios.post('/api/orders',{}); return null }\n")
  w(root, 'frontend/src/services/api.js', "import axios from 'axios'\nexport default axios.create({baseURL:'/api'})\n")
  return root
}

describe('learn', () => {
  let root, idx
  beforeAll(async () => { root = makeProject(); idx = learn.indexScan(await scanner.scanProjectAsync(root), root) })

  test('endpoints get their real mount prefix and frontend callers', async () => {
    const f = await learn.factsFor(idx)
    const e = Object.fromEntries(f.endpoints.map(x => [`${x.method} ${x.path}`, x]))
    expect(e['POST /api/auth/login']).toBeTruthy()
    expect(e['POST /api/auth/login'].callers).toContain('frontend/src/pages/Login.jsx')   // api.post('/auth/login') + baseURL /api
    expect(e['POST /api/orders'].callers).toContain('frontend/src/pages/Checkout.jsx')
    expect(f.stack).toEqual(expect.arrayContaining(['Express', 'Mongoose/MongoDB', 'JWT auth', 'React']))
    expect(f.models.map(m => m.name).sort()).toEqual(['Order', 'User'])
    expect(f.readingOrder[0].why).toMatch(/entry/)
  })

  test('trace: "what happens when user logs in" → UI → route → controller → model', async () => {
    let prompt = ''
    const r = await learn.traceFlow({ idx, query: 'what happens when a user logs in?', deps: { ai: async ({ messages }) => { prompt = messages[1].content; return '## What happens' } } })
    expect(r.found).toBe(true)
    const steps = r.chains[0].steps.map(s => `${s.role}:${s.file}`)
    expect(r.chains[0].endpoint).toBe('POST /api/auth/login')
    expect(steps).toEqual(expect.arrayContaining(['ui:frontend/src/pages/Login.jsx', 'route:backend/routes/authRoutes.js', 'controller:backend/controllers/authController.js', 'model:backend/models/User.js']))
    expect(prompt).toContain('User.findOne')           // real code was given to the model
  })

  test('trace: protected route shows middleware; unknown query is not found', async () => {
    const r = await learn.traceFlow({ idx, query: 'create an order at checkout', deps: { ai: async () => 'x' } })
    expect(r.chains[0].steps.map(s => s.role)).toEqual(expect.arrayContaining(['ui', 'route', 'middleware', 'controller', 'model']))
    const none = await learn.traceFlow({ idx, query: 'zebra unicorn', deps: { ai: async () => 'x' } })
    expect(none.found).toBe(false)
  })

  test('quiz parser: validates, shuffles, keeps the right answer mapped', () => {
    const raw = '### Q1\nWhich file hashes passwords?\nA) authController.js\nB) User.js\nC) app.js\nD) api.js\nANSWER: B\nWHY: model hook\n### Q2\nBroken one\nA) x\nB) y\nANSWER: A\nWHY: bad\n'
    const qs = learn.parseQuiz(raw)
    expect(qs).toHaveLength(1)
    expect(qs[0].options.find(o => o.id === qs[0].answer).text).toBe('User.js')
  })

  test('explain passes context and respects level', async () => {
    let sys = ''
    await learn.explainCode({ idx, abs: path.join(root, 'backend/controllers/authController.js'), level: 'simple', deps: { ai: async ({ messages }) => { sys = messages[1].content; return 'ok' } } })
    expect(sys).toContain('LEVEL: simple'); expect(sys).toContain('backend/models/User.js'); expect(sys).toContain('USED BY: backend/routes/authRoutes.js')
    await expect(learn.explainCode({ idx, snippet: '  ', deps: {} })).rejects.toThrow(/Nothing to explain/)
  })
})
