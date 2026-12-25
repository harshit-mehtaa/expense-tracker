const { tmpdir } = require('node:os')
const { join } = require('node:path')

// Dedicated project only. Never fall back to a Docker DATABASE_URL or a local secret.
function configure(env) {
  const url = new URL(env.NEON_DEMO_BASE_URL)
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !/^[a-z0-9-]+-pooler\.[a-z0-9.-]+\.neon\.tech$/.test(url.hostname) ||
      url.pathname !== '/portfolio' || url.searchParams.get('sslmode') !== 'require' ||
      !url.password || !url.username) throw Error('Expected a pooled Neon portfolio URL with TLS')
  const { JWT_SECRET: access, JWT_REFRESH_SECRET: refresh } = env
  if (!access || !refresh || access.length < 32 || refresh.length < 32 || access === refresh)
    throw Error('Set two distinct JWT secrets (32+ characters each)')
  url.searchParams.set('connection_limit', '1')
  url.searchParams.set('connect_timeout', '15')
  Object.assign(env, {
    DATABASE_URL: url.href, NODE_ENV: 'production', COOKIE_DOMAIN: '',
    FRONTEND_URL: 'https://' + (env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL),
    UPLOADS_DIR: join(tmpdir(), 'finance-demo')
  })
}

// Keep the existing cookie, token, validation, and tenant middleware in charge.
function createHandler() {
  const express = require('../backend/node_modules/express')
  const { createApp } = require('../backend/dist-vercel/app')
  const { DEMO_ADMIN_EMAIL, DEMO_MEMBER_EMAIL, demoMayRequest } = require('../backend/dist-vercel/config/demo')
  const { runAsTenant } = require('../backend/dist-vercel/config/tenant')
  const app = express()
  app.set('query parser', 'simple')
  app.set('trust proxy', 1)
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    const path = req.path.toLowerCase().replace(/\/+$/, '')
    if (!path.startsWith('/api/')) return res.sendStatus(404)
    const session = req.method === 'POST' && ['/api/auth/login','/api/auth/refresh','/api/auth/logout'].includes(path)
    if (!session && !demoMayRequest(req.method, path))
      return res.status(403).json({success:false, code:'DEMO_READ_ONLY', message:'Read-only demo'})
    if (path === '/api/health') return next()
    return runAsTenant('demo', next)
  })
  app.post('/api/auth/login', express.json({limit:'4kb'}), (req,res,next) => {
    if (!req.is('application/json') || ![DEMO_ADMIN_EMAIL, DEMO_MEMBER_EMAIL].includes(req.body?.email))
      return res.status(403).json({success:false, message:'Use a demo account'})
    next()
  })
  app.use(createApp())
  return app
}
module.exports = { configure, createHandler }
