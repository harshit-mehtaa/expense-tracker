const { execFileSync } = require('node:child_process')
const { resolve } = require('node:path')

function run(dir, entry, ...args) {
  execFileSync(process.execPath, [resolve(dir, 'node_modules', entry), ...args],
    {cwd: resolve(dir), stdio: 'inherit'})
}
process.env.VITE_API_URL = '/api'
process.env.VITE_PUBLIC_DEMO = 'true'
run('backend', 'prisma/build/index.js', 'generate')
run('backend', 'typescript/bin/tsc', '-p', 'tsconfig.build.json')
run('frontend', 'typescript/bin/tsc')
run('frontend', 'vite/bin/vite.js', 'build')
