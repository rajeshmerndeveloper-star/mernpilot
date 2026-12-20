// evals/cases.js — what "good" looks like. Add a case every time the AI gets something wrong in real use.
// retrieval: given a request, did the brain put the files a developer would open into the AI's context?
const retrieval = [
  { id: 'r-delete-user', query: 'add a delete user endpoint', expect: ['backend/controllers/userController.js', 'backend/routes/userRoutes.js', 'backend/models/User.js'] },
  { id: 'r-login-bug', query: 'login fails even when the password is right', expect: ['backend/controllers/authController.js', 'backend/routes/authRoutes.js'] },
  { id: 'r-orders-total', query: 'the orders page shows the wrong total', expect: ['frontend/src/pages/Orders.jsx', 'backend/controllers/orderController.js'] },
  { id: 'r-products-paging', query: 'add pagination to the products list', expect: ['backend/controllers/productController.js', 'backend/routes/productRoutes.js'] },
  { id: 'r-navbar', query: 'navbar link for orders is not highlighted', expect: ['frontend/src/components/Navbar.jsx'] },
  { id: 'r-stock', query: 'reduce product stock when an order is placed', expect: ['backend/controllers/orderController.js', 'backend/models/Product.js'] },
  { id: 'r-auth-mw', query: 'return 403 for non admin users in the auth middleware', expect: ['backend/middleware/auth.js'] },
  { id: 'r-token', query: 'save the token and send it with every request', expect: ['frontend/src/services/api.js'] },
  { id: 'r-mention', query: 'refactor this', mentions: ['@backend/utils/response.js'], expect: ['backend/utils/response.js'], first: 'backend/utils/response.js' },
  { id: 'r-focus', query: 'add a loading state', focus: 'frontend/src/pages/Products.jsx', expect: ['frontend/src/pages/Products.jsx', 'frontend/src/services/api.js'], first: 'frontend/src/pages/Products.jsx' },
  { id: 'r-hash-pw', query: 'passwords are saved in plain text, hash them', expect: ['backend/controllers/authController.js', 'backend/models/User.js'] },
  { id: 'r-products-error', query: 'show an error message when the products fail to load', expect: ['frontend/src/pages/Products.jsx'] },
  { id: 'r-other-orders', query: 'a user must not be able to see someone elses orders', expect: ['backend/controllers/orderController.js'] },
  { id: 'r-order-status', query: 'add an order status update endpoint', expect: ['backend/controllers/orderController.js', 'backend/routes/orderRoutes.js', 'backend/models/Order.js'] },
]

// conventions: facts about the project's own style the AI must be told.
const conventions = [
  { id: 'c-modules', re: /CommonJS/ },
  { id: 'c-response', re: /response helpers like `ok\(res/ },
  { id: 'c-validation', re: /Validation library: zod/ },
  { id: 'c-react', re: /function components \+ hooks/ },
  { id: 'c-api-client', re: /shared client `frontend\/src\/services\/api\.js`/ },
  { id: 'c-trycatch', re: /try\/catch/i },
]

// suggestions: problems the tool must find on its own (and must not invent).
const suggestions = {
  mustFind: ['no-auth', 'no-tests', 'env-example', 'readme'],     // productRoutes writes without auth; no tests; env used; no README
  mustNotFind: ['missing-endpoint', 'no-try', 'big-component'],    // frontend calls all exist; every controller has try/catch; nothing is huge
}

// live: the real AI edits a selection; checked mechanically (needs provider keys, run with --live).
const live = [
  { id: 'l-pagination', file: 'backend/controllers/productController.js', match: 'const listProducts', instruction: 'add pagination with page and limit query params (defaults 1 and 10)', must: [/req\.query/, /limit/, /skip|slice/], mustNot: [/\.\.\./, /TODO/] },
  { id: 'l-owner-scope', file: 'backend/controllers/userController.js', match: 'const getUser', instruction: 'only allow the logged in user to read their own record, otherwise return 403 using the same response helper', must: [/req\.user/, /403/, /err\(res/], mustNot: [/res\.status\(403\)/] },
  { id: 'l-validate', file: 'backend/controllers/productController.js', match: 'const createProduct', instruction: 'validate title (string) and price (positive number) with zod before creating', must: [/z\./, /safeParse|parse\(/, /400/], mustNot: [/\.\.\./] },
  { id: 'l-loading', file: 'frontend/src/pages/Products.jsx', match: 'export default function Products', instruction: 'add a loading state shown while the request is running', must: [/loading/i, /useState/], mustNot: [/\.\.\./] },
]
module.exports = { retrieval, conventions, suggestions, live }
