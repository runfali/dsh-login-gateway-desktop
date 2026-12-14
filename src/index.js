/**
 * dsh-login-gateway-desktop 插件主入口（cordis 插件，零外部依赖）。
 *
 * 本仓是 dsh-login-gateway 的**桌面端**二次开发版：为 dsh Desktop（Electron）
 * 的宿主进程（只监听回环，反代目标端口运行时自动发现）提供局域网访问入口：
 * 用户名密码登录 + 会话 Cookie + 失败限速 + 全量反向代理（HTTP + WebSocket）。
 * 首次启动可通过 /setup 引导流程创建管理员账号（用户持久化，配置零写死）。
 *
 * 注意：apply 必须是同步函数（cordis 要求 ctx.effect 在 apply 的同步执行段注册，
 * 不允许在 await 之后注册，否则抛 Invalid effect）。启动期 IO 一律用同步版本。
 */

import http from 'node:http'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { asString, checkNewPassword, checkUsername, fakeVerifyAsync, GlobalAuthThrottle, hashPassword, LoginLimiter, normalizeIp, safeEqualStr, SessionStore, uaBindKey, verifyPasswordAsync } from './auth.js'
import { dshAuthCookieName, nativeOpenAvailable, proxyRequest, proxyUpgrade } from './proxy.js'
import { defaultSettingsFilePath, settingsFilePayload } from './settings-file.js'
import { loadUsersSync, quarantineUsersSync, saveUsersSync } from './user-store.js'
import { loginPageHtml } from './login-page.js'
import { setupPageHtml } from './setup-page.js'
import { LOCALE_COOKIE, localeFromConfig, normalizeLocale, resolveLocale, t } from './i18n.js'

export const name = 'login-gateway'

const COOKIE_NAME = 'dsh_gw_session'
const MAX_BODY = 100_000
const SWEEP_INTERVAL = 30 * 60_000

/**
 * 浏览器自动请求的静态小资源（PWA manifest / favicon / robots.txt）：
 * 浏览器这些请求默认不带 Cookie。纯静态元数据无敏感信息，未登录也直接放行反代，
 * 保证标签页图标与 PWA 可安装；已登录走正常反代。
 */
const AUTO_RESOURCE_PATHS = new Set([
  '/manifest.webmanifest',
  '/favicon.svg',
  '/favicon.ico',
  '/favicon.png',
  '/apple-touch-icon.png',
  '/apple-touch-icon-precomposed.png',
  '/robots.txt',
])

/**
 * 自动静态资源判定：精确名之外，再放行常见的图标/清单前缀
 * （PWA 安装时浏览器会按 manifest 里的 icons 路径直接请求，如 /icons/xxx.png）。
 * 这些路径一律由门卫返回空响应，绝不反代真实 dsh 资源。
 */
function isAutoResource(pathname) {
  if (AUTO_RESOURCE_PATHS.has(pathname)) return true
  return pathname.startsWith('/icons/') || pathname.startsWith('/assets/icons/')
}

/** 取插件日志器；脱离 cordis 环境（直接运行/测试）时退回 console。 */
function getLog(ctx) {
  const logger = ctx?.logger ? ctx.logger('login-gateway') : null
  return (message, level = 'info') => {
    const fn = typeof logger?.[level] === 'function' ? logger[level].bind(logger) : null
    if (fn) return fn(message)
    // 脱离 cordis（直接运行/测试）时退回 console：审计日志走 stderr，
    // 不污染 stdout（dsh 的 stdout 是 Web UI 前端日志通道）。
    if (level === 'warn') console.warn('[login-gateway]', message)
    else if (level === 'error' || level === 'fatal') console.error('[login-gateway]', message)
    else console.log('[login-gateway]', message)
  }
}

function parseCookies(header) {
  const out = {}
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i >= 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim()
  }
  return out
}

/** 读取并解析请求体 JSON；非 JSON 或超大返回 null。 */
async function readJsonBody(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    chunks.push(chunk)
    total += chunk.length
    if (total > MAX_BODY) return null
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    // 只接受对象载荷：数组/null/标量一律当作非法请求体，调用方统一回 400
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed
  } catch {
    return null
  }
}

/**
 * 门卫自己生成的响应统一加安全头：防 iframe 嵌入（点击劫持/钓鱼）、
 * 防 Referer 泄漏、CSP 限制加载来源（内联样式/脚本必须 unsafe-inline）。
 * 反代透传的 dsh 响应不加（保持透传原样）。
 */
/** 门卫自产响应统一安全头（认证相关响应一律 no-store 防中间缓存残留）。 */
function sendSecurityHeaders(res) {
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'")
  // 按 content-type 声明，浏览器不做 MIME 嗅探
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')
  // HTTPS 部署补 HSTS：让浏览器后续直接走 https，压缩 SSL Strip 与首跳明文窗口。
  // 明文部署绝不发 HSTS（发了会把 http 入口彻底锁死）。开关挂在 server 实例上，
  // 避免模块级状态在同进程多实例（测试）间串味。
  if (res?.socket?.server?.__dshGatewayHsts === true) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000')
  }
}

function sendJson(res, status, data) {
  sendSecurityHeaders(res)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

function sendHtml(res, status, html) {
  sendSecurityHeaders(res)
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' })
  res.end(html)
}

function sendText(res, status, text) {
  sendSecurityHeaders(res)
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' })
  res.end(text)
}

/** 一次性令牌文件路径：与用户文件同目录。 */
function setupTokenPath(userStorePath) {
  return path.join(dirname(userStorePath), 'setup-token.txt')
}

/** 把一次性令牌写入文件（权限 0600，内容仅令牌本身），失败仅记录日志不阻塞。 */
function writeSetupToken(userStorePath, token, log) {
  const p = setupTokenPath(userStorePath)
  try {
    mkdirSync(dirname(p), { recursive: true, mode: 0o700 })
    writeFileSync(p, token, { encoding: 'utf8', mode: 0o600 })
    chmodSync(p, 0o600)
  } catch (err) {
    log(`写入一次性令牌文件失败：${err?.message ?? err}`)
  }
}

/** 删除一次性令牌文件（存在才删），失败仅记录日志。 */
function removeSetupToken(userStorePath, log) {
  const p = setupTokenPath(userStorePath)
  try {
    if (existsSync(p)) unlinkSync(p)
  } catch (err) {
    log(`删除一次性令牌文件失败：${err?.message ?? err}`)
  }
}

/** 门卫自身 TLS 配置规范化：enabled 时证书与私钥必须可读，否则显式抛错（fail-fast）。 */
function normalizeTlsConfig(raw) {
  if (!raw || raw.enabled !== true) return null
  if (typeof raw.certPath !== 'string' || typeof raw.keyPath !== 'string') {
    throw new Error('tls.enabled=true 需要提供 tls.certPath 与 tls.keyPath')
  }
  let cert
  let key
  try {
    cert = readFileSync(raw.certPath)
    key = readFileSync(raw.keyPath)
  } catch (err) {
    throw new Error(`TLS 证书/私钥读取失败：${err?.message ?? err}（certPath=${raw.certPath}）`)
  }
  return { cert, key }
}

/**
 * 解析宿主 dsh 的浏览器鉴权参数（0.1.2-alpha.1 起首页与 /api 强制浏览器会话）。
 *
 * 启动令牌的取法随宿主代际变过，按「能力在不在」分叉（不按版本号）：
 * - 0.3.0 起：connection 服务不再有 authenticatedUrl 方法；宿主 dsh-web-app
 *   在启动时以 ctx.emit(webServer, 'webserver/entry-url', baseUrl, entries)
 *   广播入口表，dsh-host-authentication-token 插件在 entries 里塞进带 token
 *   的登录 URL（官方 dsh-client-remote-connection 的 tokenLoginUrl 同款取法）。
 *   门卫向同一事件收集一份 entries，从中摘出与 authority 同源的那条 token。
 * - 旧路（≤0.2.2）：connection.authenticatedUrl(base) 直接返回带 token 的 URL。
 * 旧版宿主（≤0.1.1）两者都没有，返回 null 让反代退回原行为。
 *
 * @param {any} ctx cordis 上下文
 * @param {{ targetHost: string }} cfg
 * @param {number} targetPort
 * @returns {{ cookieName: string, token: string } | null}
 */
function resolveDshAuth(ctx, cfg, targetPort) {
  try {
    // authority 必须与门卫改写后的 Host 逐字一致（宿主按 Host 反查 Cookie 名与签名受众）。
    // targetPort 必须与本次请求的反代目标**同源**（见 resolveTarget），否则 cookie 名反推错。
    const authority = new URL(`http://${cfg.targetHost}:${targetPort}`).host
    const baseUrl = `http://${authority}`
    // 新路（0.3.0+）：经 entry-url 事件向宿主收集带 token 的登录 URL。
    // 同源过滤逐字对齐官方 tokenLoginUrl：origin + pathname 一致、且 token 恰一条。
    let webServer
    try { webServer = typeof ctx?.get === 'function' ? ctx.get('webServer') : null } catch { webServer = null }
    if (webServer && typeof ctx?.emit === 'function') {
      try {
        const entries = []
        ctx.emit(webServer, 'webserver/entry-url', baseUrl, entries)
        const root = new URL(baseUrl)
        for (const candidate of entries) {
          try {
            const url = new URL(candidate?.url)
            const tokens = url.searchParams.getAll('token')
            if (url.origin === root.origin && url.pathname === root.pathname && tokens.length === 1 && tokens[0]) {
              return { cookieName: dshAuthCookieName(authority), token: tokens[0] }
            }
          } catch { /* 单条脏 URL 跳过，继续找下一条 */ }
        }
      } catch { /* 事件收集失败则回落旧路 */ }
    }
    // 旧路（≤0.2.2）：connection.authenticatedUrl 直接拼 token。
    let conn
    try { conn = typeof ctx?.get === 'function' ? ctx.get('connection') : null } catch { return null }
    if (typeof conn?.authenticatedUrl !== 'function') return null
    const token = new URL(conn.authenticatedUrl(baseUrl)).searchParams.get('token')
    if (!token) return null
    return { cookieName: dshAuthCookieName(authority), token }
  } catch {
    return null
  }
}

/**
 * 解析反代目标端口（**自动发现**，2026-09-27 起为默认行为）。
 *
 * 为什么不能写死端口：桌面宿主的监听端口**不是契约**。0.1.x/0.2.0 的
 * `dsh-desktop-host` 曾硬编码 `args: [--port, 19387]`；**0.2.1 起改为
 * `--port 0`（由内核分配随机端口，实测 32489）**，19387 已从整个 app.asar 消失。
 * 写死它会表现为「登录成功但页面全白」，且无从归因。
 *
 * 优先级：显式配置 > 宿主 `webServer` 的实测监听端口 > 兜底常量。
 *
 * `authoritative` 表示这次结果**可信到可以缓存**：配置给的，或宿主真实 listen 出来的端口。
 * 非权威（服务还没挂载 / 端口还是 0 / 取到脏值）必须下次重查，不得缓存——
 * 否则会把错值钉死，令牌交换的 authority 随之算错（同审计第四轮的 cookie 名坑）。
 *
 * @param {{ targetPort?: number|null, ctx?: any, fallback?: number }} opts
 * @returns {{ port: number, authoritative: boolean }}
 */
export function resolveTargetPort({ targetPort, ctx, fallback = 19387 } = {}) {
  // 1) 显式配置：最权威，压过宿主实测端口（保留旧用法，向后兼容）
  if (targetPort !== undefined && targetPort !== null) {
    const port = Number(targetPort)
    if (Number.isInteger(port) && port > 0 && port <= 65535) return { port, authoritative: true }
    // 显式配置写脏了也不能带进反代，按未配置处理（回落 + 下次重查）
    return { port: fallback, authoritative: false }
  }
  // 2) 宿主实测端口：webServer 由 dsh-host-webserver 注册，服务名是 'webServer'；
  //    端口在 listen 成功后才写入 listenedPort，取到 0/undefined 说明还没就绪。
  let port
  try {
    port = ctx?.get?.('webServer')?.port
  } catch {
    return { port: fallback, authoritative: false } // 服务未挂载：本次回落，下次重试
  }
  if (Number.isInteger(port) && port > 0 && port <= 65535) return { port, authoritative: true }
  return { port: fallback, authoritative: false }
}

/**
 * 把插件配置解析成运行时 cfg。
 *
 * 导出给测试直接断言默认值（桌面端 0.0.0.0:3082 → 127.0.0.1:19387），
 * 不必起真实监听即可守住端口不漂移。
 *
 * @param {object|null} config cordis 传入的插件配置
 * @returns {object} 归一化后的运行时配置
 */
export function resolveConfig(config = {}) {
  // cordis 允许把配置写成 null（profile 里留空或 patch 生成 null）：
  // 默认参数只兜住 undefined，null 会在这里炸成 TypeError。
  const raw = config ?? {}
  return {
    listenHost: raw.listenHost ?? '0.0.0.0',
    // 3082：桌面端保留端口。3081 是 web 端 dsh-login-gateway 的保留端口，
    // 两个 profile 可能同时挂着各自的插件，撞端口会 EADDRINUSE。
    listenPort: raw.listenPort ?? 3082,
    targetHost: raw.targetHost ?? '127.0.0.1',
    // null = 自动发现：未显式配置时由 resolveTarget() 运行时读宿主 webServer 的
    // 实测监听端口（兜底 19387）。端口不是契约：0.2.1 起 dsh-desktop-host 用
    // `--port 0` 随机端口（19387 已从 asar 消失），只有实测值才可信。
    targetPort: raw.targetPort ?? null,
    sessionTtlHours: raw.sessionTtlHours ?? 24,
    maxLoginAttempts: raw.maxLoginAttempts ?? 5,
    lockMinutes: raw.lockMinutes ?? 5,
    setupMaxAttempts: raw.setupMaxAttempts ?? 5,
    setupLockMinutes: raw.setupLockMinutes ?? 30,
    proxyTimeoutMs: raw.proxyTimeoutMs ?? 60_000,
    streamIdleTimeoutMs: raw.streamIdleTimeoutMs ?? 1800_000,
    maxConnections: raw.maxConnections ?? 512,
    // 独立用户目录：web 端门卫用 ~/.dsh-login-gateway，桌面端不得共用同一份
    // users.json / setup-token.txt（两个 profile 会互相覆盖初始化状态）。
    userStorePath: raw.userStorePath ?? path.join(os.homedir(), '.dsh-login-gateway-desktop', 'users.json'),
    clientLoopbackTrust: raw.clientLoopbackTrust ?? true,
    settingsFilePath: raw.settingsFilePath ?? defaultSettingsFilePath(),
    settingsFileDownload: raw.settingsFileDownload ?? true,
    // 前置 TLS 反代（nginx/caddy）场景设 true：从 X-Forwarded-For 取真实客户端 IP，
    // 让限速按真实来源生效。直连场景必须保持 false，否则攻击者可伪造 XFF 绕过限速。
    trustProxy: raw.trustProxy ?? false,
    // 仅 trustProxy=true 时有意义：可信代理链长度，取 XFF 右起第 N 段作为客户端 IP。
    // 直连客户端只能往 XFF 左侧追加，伪造不到右起位置（fix 前取首段，可被伪造绕过限速）。
    trustedProxyHops: raw.trustedProxyHops ?? 1,
    // Cookie Secure 标记：未显式配置时跟随 tls.enabled（HTTPS 下自动开启）
    secureCookie: raw.secureCookie ?? Boolean(raw.tls?.enabled),
    // 会话容量上限：防止反复登录刷爆内存
    maxSessions: raw.maxSessions ?? 1000,
    // 全局认证计算节流：每分钟最多允许多少次「触发 scrypt 的尝试」（登录+改密合计），
    // 超限直接 429，不消耗哈希计算——防绕过双维度锁定后打满 CPU
    globalAuthRatePerMinute: raw.globalAuthRatePerMinute ?? 30,
    // 会话绑定 User-Agent：HTTP 直连场景下被嗅探的 Cookie 在不同客户端上不可复用；
    // 浏览器升级换 UA 后需重新登录。设 false 可关闭。
    bindUserAgent: raw.bindUserAgent ?? true,
    // 界面语言：'zh'/'en' 显式钉死（管理员面，浏览器 Cookie 不得覆盖）；
    // null/非法值 = 自动（Cookie > Accept-Language > 'zh' 默认中文）。
    locale: localeFromConfig(raw.locale),
  }
}

export function apply(ctx, config = {}) {
  const cfg = resolveConfig(config)
  // resolveConfig 只保留归一化后的运行时配置；TLS 证书路径等原始字段仍取原始 config。
  const raw = config ?? {}
  // 门卫自身 TLS（可选）：http+ip 直连场景下为密码与会话提供传输加密。
  // 配置错误必须显式失败——静默回退明文会让用户误以为已加密。
  const tlsCfg = normalizeTlsConfig(raw.tls)
  // config.users 种子机制已废弃（会造成"默认用户"）：配置里仍有 users 字段时忽略，不报错。
  // 新装一律强制走 /setup 引导创建账号；本地无用户数据 = 未初始化。
  const log = getLog(ctx)
  /**
   * 惰性解析宿主鉴权参数：resolved 为 null 表示本次还没解析出来（connection 服务
   * 尚未挂载），必须留待后续请求重试；只有真值才落地缓存。
   * 早期实现把 null 也当成"已解析"缓存住，导致 connection 挂载晚于首请求时
   * 令牌交换在本进程内永久失效（实测：首请求时服务未挂载 → 之后所有首页导航都 401）。
   */
  /**
   * 惰性解析反代目标端口（自动发现）。
   *
   * 与 getDshAuth 同一套「非权威不缓存」策略：权威结果（配置给的 / 宿主真实 listen 出的）
   * 落地缓存；非权威（webServer 还没挂载）不缓存，下次请求重查。
   * 这样「服务未就绪」与「服务永远缺失」共用同一条降级路径，且不会把错值钉死。
   */
  let targetPortCache
  const resolveTarget = () => {
    if (targetPortCache !== undefined) return { port: targetPortCache, authoritative: true }
    const resolved = resolveTargetPort({ targetPort: cfg.targetPort, ctx })
    if (resolved.authoritative) targetPortCache = resolved.port
    return resolved
  }
  let dshAuthCache
  const getDshAuth = () => {
    if (dshAuthCache !== undefined) return dshAuthCache
    // authority 必须与本次反代目标同源：同一个 resolveTarget() 取端口，
    // 否则 cookie 名反推错（审计第四轮的 cookie 名坑同源）
    const { port, authoritative } = resolveTarget()
    const resolved = resolveDshAuth(ctx, cfg, port)
    // 非权威端口算出来的 authority 不可信 → 不缓存，等权威了再重算
    if (resolved && authoritative) dshAuthCache = resolved
    return resolved
  }
  const sessions = new SessionStore(cfg.sessionTtlHours * 3600_000, cfg.maxSessions)
  const limiter = new LoginLimiter(cfg.maxLoginAttempts, cfg.lockMinutes * 60_000)
  const setupLimiter = new LoginLimiter(cfg.setupMaxAttempts, cfg.setupLockMinutes * 60_000)
  const changePwLimiter = new LoginLimiter(cfg.maxLoginAttempts, cfg.lockMinutes * 60_000)
  const authThrottle = new GlobalAuthThrottle(cfg.globalAuthRatePerMinute)
  let users = null
  let initialized = false
  let setupToken = null

  /**
   * 客户端来源 IP：trustProxy 时取 XFF 右起第 trustedProxyHops 段（前置反代会把
   * 直连对端追加在右侧，左侧内容客户端可随意伪造），否则用直连 socket 地址。
   */
  function getClientIp(req) {
    if (cfg.trustProxy) {
      const xff = req.headers['x-forwarded-for']
      if (typeof xff === 'string' && xff.length > 0) {
        const parts = xff.split(',').map((s) => s.trim()).filter(Boolean)
        if (parts.length > 0) {
          const hops = Math.min(Math.max(1, cfg.trustedProxyHops), parts.length)
          return normalizeIp(parts[parts.length - hops])
        }
      }
    }
    return normalizeIp(req.socket.remoteAddress)
  }

  /** 日志字段净化：防换行/控制字符伪造审计日志条目（日志注入）。 */
  const clean = (s) => String(s ?? '').replace(/[\r\n\t\x00-\x1f]+/g, ' ').slice(0, 64)

  /** 会话 Cookie 值：secureCookie 开启时追加 Secure 标记。 */
  function sessionCookie(value, maxAgeSeconds) {
    const parts = [`${COOKIE_NAME}=${value}`, `Max-Age=${maxAgeSeconds}`, 'Path=/', 'HttpOnly', 'SameSite=Strict']
    if (cfg.secureCookie) parts.push('Secure')
    return parts.join('; ')
  }

  /**
   * 吊销宿主会话 Cookie。属性必须与 dsh 自己签发的那份逐字对齐（它不带 Secure），
   * 否则浏览器按 (name, domain, path) 之外的 Secure 维度视为不同 Cookie，删不掉。
   */
  function expireDshCookie() {
    const name = getDshAuth()?.cookieName
    return name ? `${name}=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict` : null
  }

  /** secureCookie（即 HTTPS 部署）时对门卫自产响应补 HSTS。 */
  /**
   * 全局认证节流闸：login / change-password 中所有会触发 scrypt 的尝试必须先过。
   * 超限返回 true 并已写好 429 响应。
   */  function authThrottled(req, res, kind, locale = 'zh') {
    if (authThrottle.acquire()) return false
    log(`认证节流触发 ip=${clean(getClientIp(req))} kind=${kind}`)
    sendJson(res, 429, { error: t(locale, 'tooFrequent') })
    return true
  }

  // 用户加载：文件存在 → 已初始化；不存在/损坏 → 未初始化（可走 /setup 自救）
  const makeSetupToken = () => randomBytes(16).toString('hex').toUpperCase().replace(/(.{4})(?=.)/g, '$1-')
  const fileUsers = loadUsersSync(cfg.userStorePath)
  if (fileUsers !== null && !fileUsers.corrupt) {
    users = fileUsers
    initialized = true
    removeSetupToken(cfg.userStorePath, log)
    log(`已从用户文件加载 ${users.length} 个用户`)
  } else {
    if (fileUsers?.corrupt) {
      // 损坏不能让插件挂载失败：插件挂不上 = 局域网入口彻底消失，而用户几乎不可能
      // 从宿主 stderr 里归因。改为隔离损坏文件 + 退回未初始化，让用户走 /setup 自救。
      const backup = quarantineUsersSync(cfg.userStorePath)
      log(
        `用户文件损坏（${fileUsers.reason}）：${cfg.userStorePath}。` +
        (backup ? `已备份为 ${backup}，` : '备份失败（原文件保持不动），') +
        `门卫按「未初始化」启动，请访问 /setup 重新创建管理员账号`,
        'warn',
      )
    }
    setupToken = makeSetupToken()
    // 三通道输出，确保令牌可见：console 直出 stdout + ctx.logger + 写入文件（0600）
    const tokenMsg = `登录门卫未初始化，请访问 http://<主机>:${cfg.listenPort}/setup 并输入一次性令牌：${setupToken}`
    // 未初始化是需要人工介入的状态：降级成 info 容易被淹没，统一走 warn 级别
    console.log(`[login-gateway] ${tokenMsg}`)
    log(tokenMsg, 'warn')
    writeSetupToken(cfg.userStorePath, setupToken, log)
  }

  async function handleLogin(req, res, locale) {
    const ip = getClientIp(req)
    if (limiter.isLocked(ip)) {
      return sendJson(res, 401, { error: t(locale, 'lockedTooMany', cfg.lockMinutes) })
    }
    const lockMsg = (dim) => dim === 'username' || dim === 'both'
      ? t(locale, 'lockedAccount')
      : t(locale, 'lockedTooMany', cfg.lockMinutes)
    const body = await readJsonBody(req)
    if (body === null) return sendJson(res, 400, { error: t(locale, 'invalidJson') })
    const username = asString(body.username).trim()
    const password = asString(body.password)
    // 用户名维度的限速键统一小写，防 'Admin'/'ADMIN' 变体稀释锁定
    const usernameKey = username.toLowerCase()
    const preLock = limiter.lockedBy(ip, usernameKey)
    if (preLock) {
      log(`登录拒绝（已锁定） ip=${clean(ip)} user=${clean(username)}`)
      return sendJson(res, 401, { error: lockMsg(preLock) })
    }
    if (authThrottled(req, res, 'login', locale)) return
    const user = users.find((u) => u.username === username)
    if (!user || !(await verifyPasswordAsync(password, user.passwordHash))) {
      if (!user) await fakeVerifyAsync(password) // 反枚举：不存在也消耗等价计算
      const remaining = limiter.recordFailure(ip, usernameKey)
      const lock = limiter.lockedBy(ip, usernameKey)
      if (lock) {
        log(`登录失败并触发锁定 ip=${clean(ip)} user=${clean(username)}`)
        return sendJson(res, 401, { error: lockMsg(lock) })
      }
      log(`登录失败 ip=${clean(ip)} user=${clean(username)} 剩余=${remaining}`)
      return sendJson(res, 401, { error: t(locale, 'badCredentials', remaining) })
    }
    limiter.reset(ip, usernameKey)
    const token = sessions.create(user.username, cfg.bindUserAgent ? uaBindKey(req.headers['user-agent']) : null)
    res.setHeader('Set-Cookie', sessionCookie(token, cfg.sessionTtlHours * 3600))
    log(`登录成功 ip=${clean(ip)} user=${clean(username)}`)
    return sendJson(res, 200, { ok: true })
  }

  async function handleSetup(req, res, locale) {
    const ip = getClientIp(req)
    if (setupLimiter.isLocked(ip)) {
      return sendJson(res, 429, { error: t(locale, 'setupLocked', cfg.setupLockMinutes) })
    }
    const fail = (msgKey) => {
      const msg = t(locale, msgKey)
      log(`初始化失败 ip=${clean(ip)} 原因=${clean(msg)}`)
      const remaining = setupLimiter.recordFailure(ip)
      if (setupLimiter.isLocked(ip)) {
        return sendJson(res, 429, { error: t(locale, 'setupLocked', cfg.setupLockMinutes) })
      }
      return sendJson(res, 400, { error: t(locale, 'failWithRemaining', msg, remaining) })
    }
    const body = await readJsonBody(req)
    if (body === null) return sendJson(res, 400, { error: t(locale, 'invalidJson') })
    const token = asString(body.token).trim()
    const username = asString(body.username).trim()
    const password = asString(body.password)
    const password2 = asString(body.password2)
    if (!safeEqualStr(token, setupToken)) return fail('setupTokenIncorrect')
    if (!username) return fail('usernameEmpty')
    if (username.length > 64) return fail('usernameTooLong')
    // 用户名一律存原始大小写、比对大小写敏感；限制字符集保证日志不可注入
    // （日志字段另有 clean() 净化），并避免全角空白/零宽字符造成的"看不见的差异"。
    const usernameIssue = checkUsername(username)
    if (usernameIssue) return fail(usernameIssue)
    if (password.length < 8) return fail('passwordTooShort')
    const weakReason = checkNewPassword(password)
    if (weakReason) return fail(weakReason)
    if (password !== password2) return fail('passwordsMismatch')
    setupLimiter.reset(ip)
    users = [{ username, passwordHash: hashPassword(password), createdAt: new Date().toISOString() }]
    saveUsersSync(cfg.userStorePath, users)
    removeSetupToken(cfg.userStorePath, log)
    initialized = true
    setupToken = null
    log(`初始化完成：管理员账号 ${username} 已创建`)
    return sendJson(res, 200, { ok: true })
  }

  /**
   * 修改密码：需登录会话 + 当前密码验证。
   * 成功后吊销该用户名下除当前会话外的全部会话（凭据轮换后旧凭据残留访问失效）。
   */
  async function handleChangePassword(req, res, session, currentToken, locale) {
    const ip = getClientIp(req)
    // 用户名键统一小写（与 handleLogin 的 usernameKey 同源），否则大小写混用会让
    // 失败计数写进 'Admin' 而 reset 清 'admin' 清不掉。
    const usernameKey = session.username.toLowerCase()
    // 改密用独立限速器：故意不共享登录限速表——共享时用户自己把登录 IP 桶打爆
    // （改密失败也会+"1"），随后连正确密码登录都被拒；独立后改密连错只锁已登录的
    // 改密入口，正确密码登录会清空登录桶，登录永远不因改密失误被锁。
    if (changePwLimiter.isLocked(ip, usernameKey)) {
      return sendJson(res, 429, { error: t(locale, 'changePwLocked', cfg.lockMinutes) })
    }
    const body = await readJsonBody(req)
    if (body === null) return sendJson(res, 400, { error: t(locale, 'invalidJson') })
    if (authThrottled(req, res, 'change-password', locale)) return
    const oldPassword = asString(body.oldPassword)
    const newPassword = asString(body.newPassword)
    const newPassword2 = asString(body.newPassword2)
    const user = users.find((u) => u.username === session.username)
    if (!user || !(await verifyPasswordAsync(oldPassword, user.passwordHash))) {
      const remaining = changePwLimiter.recordFailure(ip, usernameKey)
      const lock = changePwLimiter.lockedBy(ip, usernameKey)
      if (lock) {
        log(`改密失败并触发锁定 ip=${clean(ip)} user=${clean(session.username)}`)
        return sendJson(res, 429, { error: t(locale, 'changePwLocked', cfg.lockMinutes) })
      }
      log(`改密失败 ip=${clean(ip)} user=${clean(session.username)} 原因=当前密码错误 剩余=${remaining}`)
      return sendJson(res, 401, { error: t(locale, 'currentPasswordIncorrect', remaining) })
    }
    if (newPassword.length < 8) return sendJson(res, 400, { error: t(locale, 'newPasswordTooShort') })
    if (newPassword.length > 1024) return sendJson(res, 400, { error: t(locale, 'newPasswordTooLong') })
    const weakReason = checkNewPassword(newPassword)
    if (weakReason) {
      log(`改密拒绝 user=${clean(session.username)} 原因=弱口令`)
      return sendJson(res, 400, { error: t(locale, weakReason) })
    }
    if (newPassword !== newPassword2) return sendJson(res, 400, { error: t(locale, 'newPasswordsMismatch') })
    if (newPassword === oldPassword) return sendJson(res, 400, { error: t(locale, 'newPasswordSameAsOld') })
    user.passwordHash = hashPassword(newPassword)
    saveUsersSync(cfg.userStorePath, users)
    // 吊销该用户其余会话（保留当前），防止旧会话在凭据轮换后继续使用
    let revoked = 0
    for (const [tok, s] of sessions.sessions) {
      if (s.username === session.username && tok !== currentToken) {
        sessions.delete(tok)
        revoked += 1
      }
    }
    changePwLimiter.reset(ip, usernameKey)
    log(`改密成功 ip=${clean(ip)} user=${clean(session.username)} 吊销其他会话 ${revoked} 个`)
    return sendJson(res, 200, { ok: true, revoked })
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://local')
    const pathname = url.pathname
    const cookies = parseCookies(req.headers.cookie)
    // 本次请求语言：配置钉死 > 浏览器 Cookie > Accept-Language > 'zh'（默认中文）
    const locale = resolveLocale({ configLocale: cfg.locale, cookieHeader: req.headers.cookie, acceptLanguage: req.headers['accept-language'] })
    if (pathname === '/__gateway/locale') {
      if (req.method !== 'POST') return sendText(res, 405, t(locale, 'onlyPost'))
      // 配置钉死语言时 Cookie 不生效（resolveLocale 里配置恒胜出）：直接说明，
      // 不写一个永远不起作用的 Cookie。
      if (cfg.locale) return sendJson(res, 409, { error: t(locale, 'localePinned'), ok: false })
      const lang = normalizeLocale(url.searchParams.get('lang'))
      if (!lang) return sendJson(res, 400, { error: 'lang', ok: false })
      const parts = [LOCALE_COOKIE + '=' + lang, 'Max-Age=31536000', 'Path=/', 'SameSite=Lax']
      if (cfg.secureCookie) parts.push('Secure')
      res.setHeader('Set-Cookie', parts.join('; '))
      return sendJson(res, 200, { ok: true, locale: lang })
    }

    const sessionBindKey = cfg.bindUserAgent ? uaBindKey(req.headers['user-agent']) : undefined
    const session = sessions.get(cookies[COOKIE_NAME], sessionBindKey)

    if (!initialized) {
      if (pathname === '/setup') {
        if (req.method === 'GET') return sendHtml(res, 200, setupPageHtml(locale, { pinned: Boolean(cfg.locale) }))
        if (req.method === 'POST') return handleSetup(req, res, locale)
        return sendText(res, 405, t(locale, 'onlyGetPost'))
      }

      if (pathname === '/') {
        sendSecurityHeaders(res)
        res.writeHead(302, { Location: '/setup' })
        res.end()
        return
      }
      return sendJson(res, 401, { error: t(locale, 'notInitialized') })
    }

    if (pathname === '/setup') return sendText(res, 410, t(locale, 'setupDone'))

    if (pathname === '/login') {
      if (req.method !== 'POST') return sendText(res, 405, t(locale, 'onlyPost'))
      return handleLogin(req, res, locale)
    }
    if (pathname === '/logout') {
      if (req.method !== 'POST') return sendText(res, 405, t(locale, 'onlyPost'))
      const username = session ? clean(session.username) : ''
      sessions.delete(cookies[COOKIE_NAME])
      // 一并吊销宿主的浏览器会话 Cookie：共享浏览器上，下一个人登录门卫后
      // 不该继承上一个人已经换到的 dsh 会话（dsh 本身单租户，无用户级会话可清）。
      const expired = [sessionCookie('', 0)]
      const dshCookie = expireDshCookie()
      if (dshCookie) expired.push(dshCookie)
      res.setHeader('Set-Cookie', expired)
      log(`登出 user=${username}`)
      sendSecurityHeaders(res)
      res.writeHead(302, { Location: '/' })
      res.end()
      return
    }
    if (!session) {
      // 浏览器自动请求的静态元数据：未登录时由门卫自产——
      // 不反代真 dsh 资源（manifest/favicon 含 "DeepSeek Harness" 指纹，会被针对性扫描利用）。
      // manifest 必须返回合法 JSON（空响应会让浏览器报 "Manifest: Syntax error"），
      // 用极简中性内容占位；robots.txt 明确 Disallow 防搜索引擎收录登录页。
      // 仅放行幂等的 GET/HEAD，其余方法一律拒绝。
      if ((req.method === 'GET' || req.method === 'HEAD') && isAutoResource(pathname)) {
        if (pathname === '/robots.txt') return sendText(res, 200, 'User-agent: *\nDisallow: /\n')
        if (pathname === '/manifest.webmanifest') {
          sendSecurityHeaders(res)
          res.writeHead(200, { 'content-type': 'application/manifest+json; charset=utf-8' })
          res.end('{"name":"Service","short_name":"Service","start_url":"/","scope":"/","display":"standalone","icons":[]}')
          return
        }
        sendSecurityHeaders(res) // 含 nosniff/去指纹头，204 也要带
        res.writeHead(204)
        res.end()
        return
      }
      if (pathname === '/') return sendHtml(res, 200, loginPageHtml(locale, { pinned: Boolean(cfg.locale) }))
      const hint = String(req.headers.accept ?? '').includes('text/html')
        ? t(locale, 'sessionExpired')
        : t(locale, 'notLoggedIn')
      return sendJson(res, 401, { error: hint })
    }

    // 门卫托管的设置文件下载（需登录）：宿主机无桌面环境时 dsh 原生打开必然失败，
    // 修改密码（需登录）：验证当前密码后轮换哈希并吊销其他会话
    if (pathname === '/change-password') {
      if (req.method !== 'POST') return sendText(res, 405, t(locale, 'onlyPost'))
      return handleChangePassword(req, res, session, cookies[COOKIE_NAME], locale)
    }
    if (cfg.settingsFileDownload && pathname === '/__gateway/settings.yaml') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, t(locale, 'onlyGetHead'))
      const payload = settingsFilePayload(cfg.settingsFilePath, locale)
      if (!payload.ok) {
        log(`设置文件下载失败：${payload.detail ?? payload.reason}`, payload.status >= 500 ? 'error' : 'warn')
        return sendJson(res, payload.status, { error: payload.reason })
      }
      if (req.method === 'HEAD') {
        sendSecurityHeaders(res)
        const { 'content-length': _len, ...headOnly } = payload.headers
        res.writeHead(payload.status, headOnly)
        return res.end()
      }
      sendSecurityHeaders(res)
      res.writeHead(payload.status, payload.headers)
      res.end(payload.body)
      return
    }

    // 反代目标与令牌交换 authority 必须同源：先解析一次目标端口。
    // （getDshAuth 内部走同一个 resolveTarget()，同一请求内缓存状态相同，取值一致）
    const dest = resolveTarget()
    return proxyRequest(req, res, cfg.targetHost, dest.port, cfg.proxyTimeoutMs, cfg.streamIdleTimeoutMs, {
      clientLoopbackTrust: cfg.clientLoopbackTrust,
      settingsDownload: cfg.settingsFileDownload && !nativeOpenAvailable(),
      trustProxy: cfg.trustProxy,
      dshAuth: getDshAuth(),
      locale,
    })
  }

  // 门卫自身 TLS（可选）：启用时 https 承载同一 handler，WS 升级路径不变
  const server = tlsCfg
    ? https.createServer({ cert: tlsCfg.cert, key: tlsCfg.key }, (req, res) => {
        handle(req, res).catch((err) => {
          log(`请求处理出错：${err?.message ?? err}`)
          if (!res.headersSent) {
            sendSecurityHeaders(res)
            res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
            res.end('内部错误')
          } else {
            res.destroy()
          }
        })
      })
    : http.createServer((req, res) => {
        handle(req, res).catch((err) => {
          log(`请求处理出错：${err?.message ?? err}`)
          if (!res.headersSent) {
            sendSecurityHeaders(res)
            res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
            res.end('内部错误')
          } else {
            res.destroy()
          }
        })
      })

  // WebSocket 升级：先校验会话（含 UA 绑定），通过后才转发给 dsh
  server.on('upgrade', (req, socket, head) => {
    const bindKey = cfg.bindUserAgent ? uaBindKey(req.headers['user-agent']) : undefined
    const session = sessions.get(parseCookies(req.headers.cookie)[COOKIE_NAME], bindKey)
    if (!initialized || !session) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nContent-Type: text/plain; charset=utf-8\r\nX-Frame-Options: DENY\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src \'self\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    proxyUpgrade(req, socket, head, cfg.targetHost, resolveTarget().port, cfg.proxyTimeoutMs, { trustProxy: cfg.trustProxy })
  })

  // 并发上限 + 收紧超时防 slowloris（Node 默认 headersTimeout 60s 过长）：
  // headersTimeout 15s 内未收全请求头断开；requestTimeout 30s 内未收全请求体断开；
  // keepAliveTimeout 5s 空闲 keep-alive 连接回收，配合 maxConnections 防止连接堆积耗资源。
  // HTTPS 部署（secureCookie）时所有门卫自产响应补 HSTS
  if (cfg.secureCookie) server.__dshGatewayHsts = true
  server.maxConnections = cfg.maxConnections
  server.headersTimeout = 15_000
  server.requestTimeout = 30_000
  server.keepAliveTimeout = 5_000

  // 持续监听错误（端口占用、运行期 accept 异常等），避免未捕获事件
  server.on('error', (err) => {
    log(`外部入口错误：${err?.message ?? err}`)
  })
  server.listen(cfg.listenPort, cfg.listenHost, () => {
    const addr = server.address()
    const shown = typeof addr === 'object' && addr ? addr.port : cfg.listenPort
    const scheme = tlsCfg ? 'https' : 'http'
    // 日志必须如实反映**这次实际用的端口与来源**，不能因为「配置是自动」就宣称发现成功：
    // 显式配置 → 直说；自动且权威 → 自动发现；自动但没拿到（webServer 未就绪）→ 兜底，
    // 让排障的人一眼看出「这里打的是兜底值，宿主端口可能另有其值」。
    const dest = resolveTarget()
    const mode = cfg.targetPort !== null
      ? ''
      : dest.authoritative
        ? '，自动发现'
        : `，兜底（宿主 webServer 未就绪，本行仅参考；下次请求重查）`
    log(`外部入口已启动：${scheme}://${cfg.listenHost}:${shown}（反代至 http://${cfg.targetHost}:${dest.port}${mode}）`)
  })

  const sweepTimer = setInterval(() => {
    sessions.sweep()
    limiter.sweep()
    setupLimiter.sweep()
    changePwLimiter.sweep()
  }, SWEEP_INTERVAL)
  sweepTimer.unref?.()

  ctx?.effect?.(() => () => {
    clearInterval(sweepTimer)
    server.close()
    // 立即回收全部存活连接（SSE/WS 长连接不阻塞插件停用）
    server.closeIdleConnections?.()
    server.closeAllConnections?.()
  })
}
