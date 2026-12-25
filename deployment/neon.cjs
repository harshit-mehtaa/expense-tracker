/** Manual, direct-connection provisioning only. Never part of a Vercel build. */
const {execFileSync} = require('node:child_process')
const {resolve} = require('node:path')
const cwd = resolve(__dirname,'../backend')
const mode = process.argv[2]
if (!['initialize','migrate'].includes(mode)) throw Error('Choose initialize or migrate')
const url = new URL(process.env.NEON_DIRECT_BASE_URL)
if (!['postgresql:','postgres:'].includes(url.protocol) || !url.password || !url.username ||
    !/^[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(url.hostname) ||
    url.hostname.includes('-pooler.') || url.pathname !== '/portfolio' ||
    url.searchParams.get('sslmode') !== 'require')
  throw Error('Use the direct TLS Neon URL for the isolated portfolio database')
function run(entry, ...args) {
  execFileSync(process.execPath,[resolve(cwd,'node_modules',entry), ...args], {
    cwd, stdio:'inherit', env:{...process.env,DATABASE_URL:url.href}
  })
}
const prisma = 'prisma/build/index.js'
run(prisma,'generate')
run(prisma,'migrate','deploy')
if (mode === 'initialize') {
  run('tsx/dist/cli.mjs','prisma/seed-demo.ts','--initialize-only')
} else {
  url.pathname = '/portfolio_demo'
  run(prisma,'migrate','deploy')
}
