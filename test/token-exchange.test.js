/**
 * 宿主浏览器鉴权「令牌交换」的端到端回归（审计第三轮补测）。
 *
 * 这是整个插件**最复杂也最危险**的一条链路：远端浏览器永远拿不到宿主打印在终端里的
 * 一次性启动令牌，所以门卫必须在「已登录用户的首页导航」上代跑一次交换
 * （宿主回 303 + Set-Cookie，门卫原样透传），否则 /api 永远 401，用户看到的界面是死的。
 *
 * 本用例用「桌面形态」的假宿主复刻 dsh 的真实行为：
 *   - authority 是 127.0.0.1:<port>（真实桌面宿主用随机端口），Cookie 名按该 authority 反推
 *   - 带正确 token 的首页导航 → 303 + Set-Cookie
 *   - 无 Cookie 的 /api → 401
 *   - 带正确 Cookie 的 /api → 200
 *
 * 四条不变量：令牌交换成功 / 令牌**绝不下发给浏览器** / 交换后可正常访问 /api /
 * 宿主会话失效时能自动重跑交换（用户不必手动清 Cookie）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { startGateway, startUpstream, request, login, cookieOf, launchTokenServices } from './helpers.js'
import { dshAuthCookieName } from '../src/proxy.js'

const LAUNCH_TOKEN = 'LAUNCH-TOKEN-ABC'

/** 起一个「桌面形态」的假宿主，返回 { port, close }。 */
async function startDesktopShapedHost() {
  let selfPort = 0
  const up = await startUpstream((req, res) => {
    const u = new URL(req.url, 'http://x')
    const authority = `127.0.0.1:${selfPort}`
    const cookieName = dshAuthCookieName(authority)
    // 首页导航 + 正确启动令牌 → 交换成功
    if (u.pathname === '/' && u.searchParams.get('token') === LAUNCH_TOKEN) {
      res.writeHead(303, {
        'cache-control': 'no-store',
        location: './',
        'set-cookie': `${cookieName}=SIGNED; Path=/; HttpOnly; SameSite=Strict`,
      })
      res.end()
      return
    }
    if (u.pathname === '/') {
      res.writeHead(401, { 'content-type': 'text/plain' })
      res.end('dsh web authentication required')
      return
    }
    const cookies = String(req.headers.cookie ?? '')
    if (cookies.includes(`${cookieName}=SIGNED`)) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
      return
    }
    res.writeHead(401, { 'content-type': 'text/plain' })
    res.end('no cookie')
  })
  selfPort = up.port
  return up
}

test('令牌交换：门卫代跑交换并把 Set-Cookie 透传给浏览器，/api 随后可用', async () => {
  const up = await startDesktopShapedHost()
  const gw = await startGateway({ targetPort: up.port, listenHost: '127.0.0.1' }, true, launchTokenServices(LAUNCH_TOKEN))
  try {
    const jar = cookieOf(await login(gw.port))
    const home = await request(gw.port, 'GET', '/', { headers: { cookie: jar } })
    assert.equal(home.status, 303, '首页导航应触发令牌交换并透传 303')

    const setCookie = home.headers['set-cookie']
    assert.ok(setCookie, '必须把宿主的 Set-Cookie 透传给浏览器')
    const dshCookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(';')[0]
    assert.match(dshCookie, /^dsh-auth-/, 'Cookie 名必须是 dsh-auth-* 形态')
    assert.match(dshCookie, /=SIGNED$/, 'Cookie 值应来自宿主')
    const rawSetCookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie)
    assert.match(rawSetCookie, /HttpOnly/)
    assert.match(rawSetCookie, /SameSite=Strict/)
    assert.ok(!/Secure/.test(rawSetCookie), '宿主 Cookie 不带 Secure，门卫登出才删得掉')

    // 拿到 dsh-auth 后 /api 应被宿主放行
    const api = await request(gw.port, 'GET', '/api', { headers: { cookie: `${jar}; ${dshCookie}` } })
    assert.equal(api.status, 200, '带宿主会话 Cookie 时 /api 应可用')
    assert.equal(api.body, '{"ok":true}')
  } finally {
    gw.stop()
    await up.close()
  }
})

test('令牌绝不下发给浏览器：所有响应体与响应头都不得含启动令牌', async () => {
  const up = await startDesktopShapedHost()
  const gw = await startGateway({ targetPort: up.port, listenHost: '127.0.0.1' }, true, launchTokenServices(LAUNCH_TOKEN))
  try {
    const jar = cookieOf(await login(gw.port))
    const home = await request(gw.port, 'GET', '/', { headers: { cookie: jar } })
    const setCookie = String(home.headers['set-cookie'] ?? '')
    const serializedHeaders = JSON.stringify(home.headers)
    assert.equal(home.body.includes(LAUNCH_TOKEN), false, '响应体不得含启动令牌')
    assert.equal(setCookie.includes(LAUNCH_TOKEN), false, 'Set-Cookie 不得含启动令牌')
    assert.equal(serializedHeaders.includes(LAUNCH_TOKEN), false, '任何响应头都不得含启动令牌')
  } finally {
    gw.stop()
    await up.close()
  }
})

test('浏览器带着失效的 dsh-auth-*：门卫剥掉坏 Cookie 重跑交换（用户不必手动清）', async () => {
  const up = await startDesktopShapedHost()
  const gw = await startGateway({ targetPort: up.port, listenHost: '127.0.0.1' }, true, launchTokenServices(LAUNCH_TOKEN))
  try {
    const jar = cookieOf(await login(gw.port))
    // 浏览器带着一个已失效的（名字对但值不对）宿主 Cookie
    const authority = `127.0.0.1:${up.port}`
    const staleName = dshAuthCookieName(authority)
    const res = await request(gw.port, 'GET', '/', { headers: { cookie: `${jar}; ${staleName}=DEAD` } })
    assert.equal(res.status, 303, '失效 Cookie 应触发重跑交换，而不是把 401 直接甩给用户')
    const setCookie = String(res.headers['set-cookie'] ?? '')
    assert.match(setCookie, /=SIGNED/, '重跑后应换到新的宿主会话')
  } finally {
    gw.stop()
    await up.close()
  }
})

test('宿主未广播 entry-url（无令牌）：完全跳过交换，不崩', async () => {
  const up = await startDesktopShapedHost()
  const gw = await startGateway({ targetPort: up.port, listenHost: '127.0.0.1' }) // 不注入 webServer / entry-url
  try {
    const jar = cookieOf(await login(gw.port))
    const home = await request(gw.port, 'GET', '/', { headers: { cookie: jar } })
    assert.equal(home.status, 401, '无令牌时应原样透传宿主 401，不得崩')
    assert.match(home.body, /authentication required/)
  } finally {
    gw.stop()
    await up.close()
  }
})

/** dsh 0.4 宿主令牌只经 'webserver/entry-url' 事件收集。 */
test('0.4：经 webserver/entry-url 事件取令牌完成交换', async () => {
  const up = await startDesktopShapedHost()
  const entryUrlListener = (baseUrl, entries) => {
    const u = new URL(baseUrl)
    u.searchParams.set('token', LAUNCH_TOKEN)
    entries.push({ label: 'dsh web', url: u.toString(), open: true })
  }
  const gw = await startGateway(
    { targetPort: up.port, listenHost: '127.0.0.1' },
    true,
    { webServer: {}, __listeners: { 'webserver/entry-url': [entryUrlListener] } },
  )
  try {
    const jar = cookieOf(await login(gw.port))
    const home = await request(gw.port, 'GET', '/', { headers: { cookie: jar } })
    assert.equal(home.status, 303, '应经事件取到令牌并完成交换（宿主回 303）')
    const setCookie = String(home.headers['set-cookie'] ?? '')
    assert.match(setCookie, /^dsh-auth-/, '应透传宿主的 dsh-auth-* Set-Cookie')
    assert.equal(setCookie.includes(LAUNCH_TOKEN), false, '启动令牌绝不得下发给浏览器')
  } finally {
    gw.stop()
    await up.close()
  }
})

test('0.4：旧 connection.authenticatedUrl 不再被采信（只保留 entry-url 路径）', async () => {
  const up = await startDesktopShapedHost()
  // 仅提供旧宿主形态的 connection，不广播 entry-url：0.4 专用实现不得回退旧路
  const legacy = {
    connection: {
      authenticatedUrl(base) {
        const u = new URL(base)
        u.searchParams.set('token', LAUNCH_TOKEN)
        return u.toString()
      },
    },
  }
  const gw = await startGateway({ targetPort: up.port, listenHost: '127.0.0.1' }, true, legacy)
  try {
    const jar = cookieOf(await login(gw.port))
    const home = await request(gw.port, 'GET', '/', { headers: { cookie: jar } })
    assert.equal(home.status, 401, '旧 connection 路径不得再触发令牌交换')
    assert.match(home.body, /authentication required/)
  } finally {
    gw.stop()
    await up.close()
  }
})


test('0.4：其他 entry-url 监听器抛错时，仍采用已收集到的令牌完成交换', async () => {
  const up = await startDesktopShapedHost()
  const entryUrlListener = (baseUrl, entries) => {
    const u = new URL(baseUrl)
    u.searchParams.set('token', LAUNCH_TOKEN)
    entries.push({ label: 'dsh web', url: u.toString(), open: true })
  }
  const boom = () => { throw new Error('unrelated listener failed') }
  const gw = await startGateway(
    { targetPort: up.port, listenHost: '127.0.0.1' },
    true,
    // 顺序与真实场景一致：先执行失败监听器，再执行令牌 provider；两者都执行后 emit 抛 AggregateError
    { webServer: {}, __listeners: { 'webserver/entry-url': [boom, entryUrlListener] } },
  )
  try {
    const jar = cookieOf(await login(gw.port))
    const home = await request(gw.port, 'GET', '/', { headers: { cookie: jar } })
    assert.equal(home.status, 303, 'emit 聚合异常不得丢弃已取得的令牌')
    const setCookie = String(home.headers['set-cookie'] ?? '')
    assert.match(setCookie, /^dsh-auth-/, '应透传宿主的 dsh-auth-* Set-Cookie')
    assert.equal(setCookie.includes(LAUNCH_TOKEN), false, '启动令牌绝不得下发给浏览器')
  } finally {
    gw.stop()
    await up.close()
  }
})
