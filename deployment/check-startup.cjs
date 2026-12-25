const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')
const { configure, createHandler } = require('./runtime.cjs')
const Module = require('node:module')

// Verify the compiled entry path without opening a database connection.
const original = Module._load
const loads = []
Module._load = function (id, ...args) {
  if (/^(pdf-parse|pdfjs-dist|@napi-rs\/canvas)/.test(id)) {
    loads.push(id)
    throw new Error('Unexpected PDF dependency in demo build')
  }
  return original.call(this, id, ...args)
}
async function check() {
  configure(Object.assign(process.env, {
    NEON_DEMO_BASE_URL: 'postgresql://user:pass@ep-build-pooler.us.aws.neon.tech/portfolio?sslmode=require',
    JWT_SECRET: randomBytes(48).toString('hex'),
    JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
    VERCEL_URL: 'example.invalid'
  }))
  assert.equal(typeof createHandler(), 'function')
  const { parsePDF } = require('../backend/dist-vercel/services/importService')
  const result = await parsePDF(Buffer.alloc(0))
  assert.match(result.errors[0].message, /PDF imports are disabled/)
  assert.deepEqual(loads, [])
  console.log('Read-only API verified without PDF.js or native canvas')
}
check().finally(() => { Module._load = original })
