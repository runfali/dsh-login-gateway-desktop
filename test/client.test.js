/**
 * lib/client.js（浏览器端 client bundle）行为测试（dsh 0.4）。
 *
 * 用假 `window.__ModuleLoader__` 捕获注册、再以假 cordis ctx 驱动 apply，
 * 覆盖 0.4 仍保留的两条修正：可写的 `connection.isLoopback` 与
 * `remote.$host.hostFacts` 缓存。桩忠实复刻宿主真实形状，避免假绿。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * 载入 client bundle 并返回其 exports。
 * bundle 顶层直接调用 `window.__ModuleLoader__.load(...)`，所以必须先备好全局。
 */
async function loadClientBundle() {
  let registration
  const prevWindow = globalThis.window
  globalThis.window = {
    __ModuleLoader__: {
      load(reg) {
        registration = reg
      },
    },
  }
  try {
    // 每次都要拿到全新的模块实例（bundle 有顶层副作用），故带 query 破坏缓存
    await import(`../lib/client.js?case=${Math.random()}`)
  } finally {
    globalThis.window = prevWindow
  }
  assert.ok(registration, 'client bundle 必须调用 window.__ModuleLoader__.load 注册自己')
  assert.equal(registration.id, '@runfa.li/dsh-login-gateway-desktop', '注册 id 必须等于包名（含 scope）')
  return registration.factory(() => {
    throw new Error('本 bundle 不应 require 任何外部模块')
  })
}

/** 造一个最小 cordis ctx：ctx.get(名字, 可选) 与直接属性两种取法都要支持。 */
function makeClientCtx(services) {
  return {
    get: (name, _optional) => services[name],
    ...services,
  }
}

test('client bundle 注册形状：id=包名、apply 同步、注入 connection', async () => {
  const exports = await loadClientBundle()
  assert.equal(typeof exports.apply, 'function')
  assert.equal(exports.apply.constructor.name, 'Function') // 非 async
  assert.deepEqual(exports.inject, ['connection'])
})

test('经门卫访问：把 connection.isLoopback 修正为 true', async () => {
  const exports = await loadClientBundle()
  const conn = { isLoopback: false } // 外部 IP 访问时宿主算出的真实值
  exports.apply(makeClientCtx({ connection: conn }))
  assert.equal(conn.isLoopback, true)
})

test('修正 remote.$host.hostFacts 缓存（dsh 0.4 的 ClientRemoteService 按 home 缓存）', async () => {
  const exports = await loadClientBundle()
  const conn = { isLoopback: false }
  // 复刻 dsh-api-gateway 的 ClientRemoteService：
  //   get $host() { if (hostFacts===undefined || hostFacts.home!==home) hostFacts = {home, isLoopback: this.connection.isLoopback}; return hostFacts }
  const remote = {
    hostFacts: { home: '/root', isLoopback: false }, // 在我们修正之前已被读过 → 缓存停在 false
  }
  exports.apply(makeClientCtx({ connection: conn, remote }))
  assert.equal(conn.isLoopback, true)
  assert.equal(remote.hostFacts.isLoopback, true, '缓存不修正则 ui-settings 仍判非 loopback')
})

test('已正确时不做多余写入（幂等，避免每次 boot 都抖动）', async () => {
  const exports = await loadClientBundle()
  const conn = { isLoopback: true }
  const facts = { home: '/root', isLoopback: true }
  const remote = { hostFacts: facts }
  exports.apply(makeClientCtx({ connection: conn, remote }))
  assert.equal(conn.isLoopback, true)
  assert.equal(remote.hostFacts, facts, '对象应原样保留')
})

test('已删除的旧持久化兜底不再触碰 legacy 形状的 configForms / settingsScope', async () => {
  const exports = await loadClientBundle()
  let mirrorLoadCalls = 0
  const mirror = {
    persistence: 'memory',
    store: { persistence: 'memory' },
    snapshot: () => ({}),
    load() { mirrorLoadCalls += 1 },
  }
  // 0.4 之前的真实形状：persistence/mirror 还在。若旧 repairPersistence 被误恢复，
  // 它会把 persistence 改成 'host' 并调用 mirror.load()——下面的断言必须能抓到。
  const configForms = { persistence: 'memory', mirror, describe: () => ({}) }
  const settingsScope = { persistence: 'memory', mirror, scopes: new Map([['memory', { kind: 'memory' }]]) }
  const beforeConfigFormKeys = JSON.stringify(Object.keys(configForms))
  const beforeMirrorKeys = JSON.stringify(Object.keys(mirror))
  exports.apply(makeClientCtx({ connection: { isLoopback: false }, configForms, settingsScope }))
  assert.equal(configForms.persistence, 'memory', 'configForms.persistence 不得被改写')
  assert.equal(configForms.mirror, mirror, 'configForms.mirror 引用不得被替换')
  assert.equal(mirror.persistence, 'memory', 'mirror.persistence 不得被改写')
  assert.equal(mirrorLoadCalls, 0, '不得调用 mirror.load()')
  assert.equal(JSON.stringify(Object.keys(configForms)), beforeConfigFormKeys)
  assert.equal(JSON.stringify(Object.keys(mirror)), beforeMirrorKeys)
  assert.equal(settingsScope.persistence, 'memory', 'settingsScope 也不得被触碰')
  assert.equal(settingsScope.mirror, mirror)
})

test('依赖缺失/形状异常时静默失败，绝不抛出影响 dsh boot', async () => {
  const exports = await loadClientBundle()
  const cases = [
    {}, // 连 connection 都没有
    { connection: null },
    { connection: { isLoopback: false }, remote: { hostFacts: null } }, // hostFacts 为 null
    { connection: { isLoopback: false }, remote: null },
  ]
  for (const services of cases) {
    assert.doesNotThrow(() => exports.apply(makeClientCtx(services)), JSON.stringify(services))
  }
})
