/**
 * 登出吊销宿主浏览器会话的回归（审计第四轮补测）。
 *
 * 这条用例同时守住两边：
 *   1. 宿主广播带 token 的 entry-url 时，登出必须把宿主的 dsh-auth-* 一并吊销（否则共享浏览器上
 *      下一个人登录门卫后会继承上一个人换到的 dsh 会话）；
 *   2. 拿不到启动令牌时（事件未广播），登出不得崩、只吊销门卫自己的会话。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { startGateway, startUpstream, request, login, cookieOf, launchTokenServices } from './helpers.js'
import { dshAuthCookieName } from '../src/proxy.js'

test('登出：吊销门卫会话 + 宿主的 dsh-auth-*（宿主广播 entry-url 时）', async () => {
  // startGateway 默认给一个明确的空闲目标端口（宿主用随机端口，19387 只是失效的旧默认值）
  const gw = await startGateway({ listenHost: '127.0.0.1' }, true, launchTokenServices('LAUNCH-TOKEN'))
  try {
    const jar = cookieOf(await login(gw.port))
    const res = await request(gw.port, 'POST', '/logout', { headers: { cookie: jar } })
    assert.equal(res.status, 302, '登出应 302 回登录页')

    const setCookies = [].concat(res.headers['set-cookie'] ?? []).map(String)
    assert.ok(
      setCookies.some((c) => /^dsh_gw_session=;/.test(c)),
      `必须吊销门卫自己的会话，实际：${JSON.stringify(setCookies)}`,
    )

    // Cookie 名必须与门卫改写后的 authority（targetHost:targetPort）反推的一致
    const expected = dshAuthCookieName(`127.0.0.1:${gw.cfg.targetPort}`)
    assert.ok(
      setCookies.some((c) => c.startsWith(`${expected}=`) && c.includes('Max-Age=0')),
      `必须吊销宿主会话 ${expected}，实际：${JSON.stringify(setCookies)}`,
    )

    // 删除按 (name, domain, path) 匹配：宿主经 HTTP 签发不带 Secure，这里同名同 Path 且不加 Secure
    const dshLine = setCookies.find((c) => c.startsWith(`${expected}=`))
    assert.equal(dshLine.includes('Secure'), false, '吊销时不得加 Secure（宿主 hop 是 HTTP，签发同样不带）')
    assert.match(dshLine, /HttpOnly/)
  } finally {
    gw.stop()
  }
})

test('登出：无启动令牌时不崩，只吊销门卫会话', async () => {
  const gw = await startGateway({ listenHost: '127.0.0.1' })
  try {
    const jar = cookieOf(await login(gw.port))
    const res = await request(gw.port, 'POST', '/logout', { headers: { cookie: jar } })
    assert.equal(res.status, 302)
    const setCookies = [].concat(res.headers['set-cookie'] ?? []).map(String)
    assert.ok(setCookies.some((c) => /^dsh_gw_session=;/.test(c)), '门卫会话仍必须吊销')
    assert.equal(
      setCookies.some((c) => c.includes('dsh-auth-')),
      false,
      '拿不到宿主 Cookie 名时不得凭空编一个',
    )
  } finally {
    gw.stop()
  }
})

test('只提供旧 connection.authenticatedUrl 时不再交换：首页透传宿主 401 且不带 token，登出只吊销门卫会话', async () => {
  const seen = []
  const up = await startUpstream((req, res) => {
    seen.push(req.url)
    res.writeHead(401, { 'content-type': 'text/plain' })
    res.end('unauthorized')
  })
  const legacy = { connection: { authenticatedUrl: (base) => base + '/?token=OLD' } }
  const gw = await startGateway({ targetPort: up.port, listenHost: '127.0.0.1' }, true, legacy)
  try {
    const jar = cookieOf(await login(gw.port))
    const home = await request(gw.port, 'GET', '/', { headers: { cookie: jar } })
    assert.equal(home.status, 401, '无 entry-url 令牌时首页应原样透传宿主的 401（不是 502/303）')
    assert.equal(seen.length, 1, '首页应只向上游发一次请求')
    assert.equal(new URL(seen[0], 'http://x').searchParams.has('token'), false, '旧 connection 路径不得携带 token 访问上游')
    const res = await request(gw.port, 'POST', '/logout', { headers: { cookie: jar } })
    assert.equal(res.status, 302, '无宿主 Cookie 名时登出仍需正常收尾')
    const setCookies = [].concat(res.headers['set-cookie'] ?? []).map(String)
    assert.ok(setCookies.some((c) => /^dsh_gw_session=;/.test(c)), '门卫会话仍必须吊销')
    assert.equal(setCookies.some((c) => c.includes('dsh-auth-')), false, '拿不到宿主 Cookie 名时不得凭空编一个')
  } finally {
    gw.stop()
    await up.close()
  }
})
