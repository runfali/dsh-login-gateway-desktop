/**
 * i18n：词典完整性（zh/en 同构）+ resolveLocale 优先级 + 端点到端到端语言切换。
 * 断言要点：默认 zh；配置 locale 钉死时 Cookie 不得覆盖；Cookie 优先于 Accept-Language；
 * /__gateway/locale 写 dsh_gw_locale Cookie（Path=/、SameSite=Lax，Secure 跟随 secureCookie）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { MESSAGES, normalizeLocale, resolveLocale, t, localeFromAcceptLanguage } from '../src/i18n.js'
import { request, startGateway } from './helpers.js'

test('词典 zh/en 键集合同构且无空值', () => {
  const zk = Object.keys(MESSAGES.zh).sort()
  const ek = Object.keys(MESSAGES.en).sort()
  assert.deepEqual(ek, zk)
  for (const k of zk) {
    assert.notEqual(String(MESSAGES.zh[k]), '', k + ' zh 为空')
    assert.notEqual(String(MESSAGES.en[k]), '', k + ' en 为空')
  }
})

test('normalizeLocale / localeFromAcceptLanguage：识别与默认中文', () => {
  assert.equal(normalizeLocale('en-US'), 'en')
  assert.equal(normalizeLocale(' EN '), 'en')
  assert.equal(normalizeLocale('zh-TW'), 'zh')
  assert.equal(normalizeLocale('fr'), null)
  assert.equal(normalizeLocale(''), null)
  assert.equal(normalizeLocale(null), null)
  assert.equal(localeFromAcceptLanguage('en-US,en;q=0.9,zh;q=0.8'), 'en')
  assert.equal(localeFromAcceptLanguage('zh;q=0.5,en;q=0.9'), 'en') // q 值优先
  assert.equal(localeFromAcceptLanguage('fr-FR'), 'zh') // 未知语言默认中文
  assert.equal(localeFromAcceptLanguage(''), 'zh')
})

test('resolveLocale 优先级：配置 > Cookie > Accept-Language > zh', () => {
  assert.equal(resolveLocale({}), 'zh')
  assert.equal(resolveLocale({ acceptLanguage: 'en' }), 'en')
  assert.equal(resolveLocale({ cookieHeader: 'dsh_gw_locale=en', acceptLanguage: 'zh' }), 'en')
  assert.equal(resolveLocale({ configLocale: 'zh', cookieHeader: 'dsh_gw_locale=en' }), 'zh') // 钉死不被 Cookie 覆盖
  assert.equal(resolveLocale({ configLocale: 'en', cookieHeader: 'dsh_gw_locale=zh', acceptLanguage: 'zh' }), 'en')
  assert.equal(resolveLocale({ cookieHeader: 'dsh_gw_locale=%E0%A4%A' }), 'zh') // 畸形编码不抛，回落默认
})

test('t 函数型文案与缺 key 回落', () => {
  assert.match(t('zh', 'badCredentials', 3), /剩余可尝试次数：3/)
  assert.match(t('en', 'badCredentials', 3), /attempts remaining: 3/)
  assert.equal(t('xx', 'titleLogin'), t('zh', 'titleLogin')) // 未知 locale 回落中文
  assert.equal(t('zh', 'noSuchKeyXYZ'), 'noSuchKeyXYZ')
})

test('登录页/设置页按 locale 出文案（默认 zh，Accept-Language 与 Cookie 生效）', async () => {
  const gw = await startGateway({}, false)
  try {
    const def = await request(gw.port, 'GET', '/setup', {})
    assert.equal(def.status, 200)
    assert.match(def.body, /初始化设置 - dsh/)
    assert.match(def.body, /id="lang-switch"/)
    const enByHeader = await request(gw.port, 'GET', '/setup', { headers: { 'accept-language': 'en-US' } })
    assert.match(enByHeader.body, /Initial setup - dsh/)
    assert.match(enByHeader.body, /<html[^>]*lang="en"/)
    assert.match(enByHeader.body, /data-locale="zh"/) // 切换按钮指向另一语言
    assert.doesNotMatch(enByHeader.body, /一次性令牌\n/) // 英文页不应再出现中文标签行
    const enByCookie = await request(gw.port, 'GET', '/setup', { headers: { cookie: 'dsh_gw_locale=en' } })
    assert.match(enByCookie.body, /Initial setup - dsh/)
  } finally { await gw.stop() }
})

test('语言切换端点写 Cookie 且后续页面按新语言出文案', async () => {
  const gw = await startGateway({}, true)
  try {
    const home = await request(gw.port, 'GET', '/', {})
    assert.match(home.body, /登录 - dsh/)
    const sw = await request(gw.port, 'POST', '/__gateway/locale?lang=en', {})
    assert.equal(sw.status, 200)
    const cookie = String(sw.headers['set-cookie'] ?? '')
    assert.match(cookie, /^dsh_gw_locale=en/)
    assert.match(cookie, /Path=\//)
    assert.match(cookie, /SameSite=Lax/)
    const enHome = await request(gw.port, 'GET', '/', { headers: { cookie: 'dsh_gw_locale=en' } })
    assert.match(enHome.body, /Sign in - dsh/)
    const bad = await request(gw.port, 'POST', '/__gateway/locale?lang=fr', {})
    assert.equal(bad.status, 400)
  } finally { await gw.stop() }
})

test('配置 locale 钉死时 Cookie 不覆盖（API 错误文案语言）', async () => {
  const gw = await startGateway({ locale: 'zh' }, true)
  try {
    const login = await request(gw.port, 'POST', '/login', {
      headers: { 'content-type': 'application/json', cookie: 'dsh_gw_locale=en' },
      body: JSON.stringify({ username: 'admin', password: 'wrong-password' }),
    })
    assert.equal(login.status, 401)
    assert.match(JSON.parse(login.body).error, /用户名或密码错误/) // 仍中文
  } finally { await gw.stop() }
})

test('API 错误文案随 Accept-Language 出英文', async () => {
  const gw = await startGateway({}, true)
  try {
    const login = await request(gw.port, 'POST', '/login', {
      headers: { 'content-type': 'application/json', 'accept-language': 'en' },
      body: JSON.stringify({ username: 'admin', password: 'wrong-password' }),
    })
    assert.equal(login.status, 401)
    assert.match(JSON.parse(login.body).error, /Incorrect username or password/)
  } finally { await gw.stop() }
})
test('配置钉死语言：页面不渲染切换按钮，切换端点 409 且不写 Cookie', async () => {
  const gw = await startGateway({ locale: 'en' }, true)
  try {
    const home = await request(gw.port, 'GET', '/', {
      headers: { cookie: 'dsh_gw_locale=zh', 'accept-language': 'zh-CN' },
    })
    assert.match(home.body, /Sign in - dsh/) // 配置压过 Cookie 与 Accept-Language
    assert.doesNotMatch(home.body, /id="lang-switch"/) // 不提供点不动的假开关
    const sw = await request(gw.port, 'POST', '/__gateway/locale?lang=zh')
    assert.equal(sw.status, 409)
    assert.match(JSON.parse(sw.body).error, /fixed by server configuration/)
    assert.equal(sw.headers['set-cookie'], undefined)
  } finally { await gw.stop() }

  const fresh = await startGateway({ locale: 'zh' }, false)
  try {
    const setup = await request(fresh.port, 'GET', '/setup', { headers: { 'accept-language': 'en' } })
    assert.match(setup.body, /初始化设置 - dsh/)
    assert.doesNotMatch(setup.body, /id="lang-switch"/)
  } finally { await fresh.stop() }
})
