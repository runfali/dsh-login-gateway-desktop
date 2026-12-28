/**
 * 测试基建：假 cordis ctx、临时目录、网关/上游启动器、HTTP 客户端工具。
 * 零外部依赖，仅 node 内置模块。
 */

import net from 'node:net'
import http from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

/** 找一个当前空闲的 TCP 端口（存在微小竞态，测试场景足够）。 */
export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

/**
 * 假 cordis ctx：收集 effect disposer 与日志。
 * services 可按服务名提供 ctx.get 的答案（如 { webServer: {...} }）；不传时
 * ctx.get 一律返回 undefined。emit 的 thisArg 作用域过滤 / hook.removed 未建模，
 * 只按 __listeners[event] 依次调用并复刻「全部执行后聚合抛错」的异常语义。
 */
export function makeCtx(services = {}) {
  const disposers = []
  const logs = []
  const levels = [] // 与 logs 平行的级别记录：断言插件走了 warn/error 而非一律 info
  return {
    levels,
    ctx: {
      get(name) {
        return services[name]
      },
      effect(fn) {
        disposers.push(fn())
      },
      logger() {
        // 与真实 cordis logger 一致：分级方法齐备。插件按级别调用（warn/error），
        // 只提供 info 会让分级降级逻辑被静默绕过（测试假绿）。
        const record = (level) => (...a) => {
          levels.push(level)
          logs.push(a.map(String).join(' '))
        }
        return { info: record('info'), warn: record('warn'), error: record('error'), fatal: record('fatal') }
      },
      // cordis emit 极简替身：剥 thisArg 与事件名，把其余参数原样喂给
      // listeners[name]。异常语义与 cordis EventsService.emit 对齐：某个监听器
      // 抛错后继续执行其余监听器（token provider 可能已写入 entries），最后统一
      // 抛 AggregateError。作用域过滤未建模：假桩假定所有监听器共享根作用域。
      emit(...args) {
        const rest = [...args]
        const thisArg = (typeof rest[0] === 'object' && rest[0] !== null) || typeof rest[0] === 'function' ? rest.shift() : null
        const name = rest.shift()
        const errors = []
        for (const cb of services.__listeners?.[name] ?? []) {
          try {
            cb.apply(thisArg, rest)
          } catch (err) {
            errors.push(err)
          }
        }
        if (errors.length > 0) throw new AggregateError(errors, `emit ${String(name)} failed`)
      },
    },
    logs,
    dispose() {
      for (const d of disposers) {
        try {
          d()
        } catch {
          /* 忽略停机异常 */
        }
      }
    },
  }
}

export function tempDir(prefix = 'gw-test') {
  return mkdtempSync(path.join(tmpdir(), prefix + '-'))
}

/**
 * 模拟 dsh 0.4 宿主暴露启动令牌的方式：webServer 服务 + webserver/entry-url
 * 事件监听器（dsh-host-authentication-token 在 entries 里塞入带 token 的 URL）。
 * 供 startGateway 的 services 参数使用；extra 可叠加其它假服务（如 webServer.port）。
 */
export function launchTokenServices(token, extra = {}) {
  const listener = (baseUrl, entries) => {
    const url = new URL(baseUrl)
    url.searchParams.set('token', token)
    entries.push({ label: 'dsh web', url: url.toString(), open: true })
  }
  return {
    webServer: {},
    ...extra,
    __listeners: { 'webserver/entry-url': [listener] },
  }
}

function waitForPort(port, host = '127.0.0.1', timeoutMs = 3000) {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const sock = net.connect(port, host)
      sock.on('connect', () => {
        sock.destroy()
        resolve()
      })
      sock.on('error', () => {
        sock.destroy()
        if (Date.now() - started > timeoutMs) return reject(new Error(`gateway not listening on ${host}:${port}`))
        setTimeout(attempt, 30)
      })
    }
    attempt()
  })
}

/**
 * 启动门卫插件实例。默认预置已初始化管理员 admin/password123，
 * seedUsers=false 时保持未初始化状态（走 /setup 引导流程测试）。
 * 返回 { port, logs, home, userStorePath, stop }。
 */
export async function startGateway(overrides = {}, seedUsers = true, services = {}) {
  const [{ apply }, { hashPassword }, { saveUsersSync }] = await Promise.all([
    import('../src/index.js'),
    import('../src/auth.js'),
    import('../src/user-store.js'),
  ])
  const home = tempDir()
  const userStorePath = path.join(home, 'users.json')
  if (seedUsers) {
    saveUsersSync(userStorePath, [
      { username: 'admin', passwordHash: hashPassword('password123'), createdAt: new Date().toISOString() },
    ])
  }
  const pack = makeCtx(services)
  // targetPort 必须给一个**明确的死端口**，否则会回落到插件默认值 19387 ——
  // 也就是用户真实在跑的 dsh Desktop 宿主。实测（2026-09-27）：不传时测试会真的
  // 把请求打到活宿主上（读到它的 401 正文），既是越权副作用，也让断言随宿主状态
  // 时真时假。默认指向 freePort() 拿到的空闲端口（无人监听 → 502），
  // 需要打真实宿主的用例（desktop-live-host）自己显式覆盖。
  const deadTarget = await freePort()
  const cfg = {
    listenHost: '127.0.0.1',
    listenPort: await freePort(),
    targetPort: deadTarget,
    userStorePath,
    settingsFilePath: path.join(home, 'settings.yaml'),
    ...overrides,
  }
  apply(pack.ctx, cfg)
  await waitForPort(cfg.listenPort, cfg.listenHost)
  return { port: cfg.listenPort, logs: pack.logs, home, userStorePath, cfg, stop: () => pack.dispose() }
}

/** 启动模拟上游 dsh（普通 HTTP server，可另挂 upgrade 监听）。 */
export async function startUpstream(handler) {
  const server = http.createServer(handler)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { port: server.address().port, server, close: () => new Promise((r) => server.close(r)) }
}

/** 小型 HTTP 客户端。body 为字符串/Buffer；无 body 时以 GET 语义收尾。 */
export function request(port, method, p, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          rawHeaders: res.rawHeaders,
          body: Buffer.concat(chunks).toString('utf8'),
        }),
      )
    })
    req.on('error', reject)
    if (body !== null) req.end(body)
    else req.end()
  })
}

/** 用 admin 凭据登录，返回响应。 */
export function login(port, username = 'admin', password = 'password123') {
  return request(port, 'POST', '/login', {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
}

/** 从 Set-Cookie 取裸 cookie 对（name=value）。 */
export function cookieOf(res) {
  const setc = res.headers['set-cookie']
  if (!Array.isArray(setc) || !setc[0]) throw new Error('no Set-Cookie in response')
  return setc[0].split(';')[0]
}
