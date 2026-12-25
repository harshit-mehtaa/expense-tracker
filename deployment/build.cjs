const { execFileSync } = require('node:child_process')
const { copyFileSync } = require('node:fs')
const { resolve } = require('node:path')

function run(dir, entry, ...args) {
  execFileSync(process.execPath, [resolve(dir, 'node_modules', entry), ...args],
    {cwd: resolve(dir), stdio: 'inherit'})
}
process.env.VITE_API_URL = '/api'
process.env.VITE_PUBLIC_DEMO = 'true'
run('backend', 'prisma/build/index.js', 'generate')
run('backend', 'typescript/bin/tsc', '-p', 'tsconfig.build.json', '--outDir', 'dist-vercel')
// Substitute only in the isolated serverless output, before Vercel traces the function.
copyFileSync('deployment/pdf-disabled.cjs', 'backend/dist-vercel/services/pdfEngine.js')
execFileSync(process.execPath, ['deployment/check-startup.cjs'], {stdio:'inherit'})
run('frontend', 'typescript/bin/tsc')
run('frontend', 'vite/bin/vite.js', 'build')
