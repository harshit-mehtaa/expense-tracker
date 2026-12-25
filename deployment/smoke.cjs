const assert = require('node:assert/strict')
const {randomBytes} = require('node:crypto')
const request = require('../backend/node_modules/supertest')
const {configure,createHandler} = require('./runtime.cjs')
const secret = () => randomBytes(48).toString('hex')
const fake = {JWT_SECRET:secret(), JWT_REFRESH_SECRET:secret(), VERCEL_URL:'demo.example'}
assert.throws(()=>configure({...fake,NEON_DEMO_BASE_URL:'postgres://user:pass@localhost/portfolio'}))
configure(Object.assign(fake,{NEON_DEMO_BASE_URL:'postgres://user:pass@ep-test-pooler.us.aws.neon.tech/portfolio?sslmode=require'}))
assert.equal(fake.COOKIE_DOMAIN,'')
const local = new URL(process.env.DATABASE_URL)
assert.equal(local.hostname,'127.0.0.1')
assert.equal(local.pathname,'/portfolio')
Object.assign(process.env,fake,{DATABASE_URL:local.href})
async function test(){
  const app = request(createHandler())
  const auth = '/api/auth/'
  const accounts = (await app.get(auth+'demo').expect(200)).body.data
  assert.ok(accounts?.admin && accounts?.member)
  await app.post(auth+'login').send({email:'other@example.org',password:'invalid'}).expect(403)
  await app.post(auth+'login').type('form').send(accounts.member).expect(403)
  await app.get('/api/admin/backup').expect(403)
  await app.post('/api/documents').expect(403)
  await app.get('/api/dashboard/summary').expect(401)
  for(const login of [accounts.admin,accounts.member]){
    const response = await app.post(auth+'login').send(login).expect(200)
    const cookie=response.headers['set-cookie'][0]
    assert.match(cookie,/Secure/)
    assert.match(cookie,/HttpOnly/)
    assert.doesNotMatch(cookie,/Domain=/i)
    const token='Bearer '+response.body.data.accessToken
    await app.get('/api/dashboard/summary').set('Authorization',token).expect(200)
    await app.post('/api/transactions').set('Authorization',token).send({}).expect(403)
    const refreshed=await app.post(auth+'refresh').set('Cookie',cookie.split(';')[0]).expect(200)
    await app.post(auth+'logout').set('Cookie',refreshed.headers['set-cookie'][0].split(';')[0]).expect(200)
  }
  console.log('Demo smoke passed')
}
test().catch(e=>{console.error(e);process.exitCode=1})
