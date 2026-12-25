const { configure, createHandler } = require('../deployment/runtime.cjs')
configure(process.env)
module.exports = createHandler()
