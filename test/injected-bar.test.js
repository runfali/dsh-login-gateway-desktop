/**
 * 反代 HTML 注入的悬浮改密/退出栏：在 DOM 桩里真实执行注入脚本。
 *
 * 背景（2026-12-14 审计 P1）：i18n 改造把脚本里的中文字面量换成
 * `JSON.stringify(L('key'))`，但 L 是服务端闭包、浏览器里不存在——注入脚本一执行
 * 就抛 ReferenceError: L is not defined，悬浮栏整块不挂载。旧用例只断言 HTML 里
 * 出现 `dsh-gw-logout-btn` 字样（该字符串仍在脚本源码里），所以全绿也照样漏。
 * 这里以「执行后不抛、按钮真的挂上、文案是本语言译文」为准。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'

import { cookieOf, login, request, startGateway, startUpstream } from './helpers.js'

/** 极简 DOM 桩：记录所有 createElement 出来的节点，供断言读取文案。 */
function makeDom(fetchStub) {
  const made = []
  const make = () => {
    const el = {
      style: {}, dataset: {}, textContent: '', title: '', id: '', type: '', value: '', placeholder: '',
      children: [], onclick: null, onmouseenter: null, onmouseleave: null,
      appendChild(child) { this.children.push(child) },
      setAttribute(name, value) { this[name] = value },
      remove() {},
      addEventListener() {},
    }
    made.push(el)
    return el
  }
  const document = {
    body: make(),
    createElement: make,
    getElementById: () => null,
    addEventListener: (name, cb) => { if (name === 'DOMContentLoaded') cb() },
  }
  return { made, document, window: {}, confirm: () => true, setTimeout, fetch: fetchStub }
}

function extractBarScript(html) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])
  return scripts.find((s) => s.includes('dsh-gw-bar'))
}

/** 起假上游 + 门卫，登录后取回被注入的首页 HTML 里的悬浮栏脚本。 */
async function loadBarScript(locale) {
  const upstream = await startUpstream((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><html><head></head><body>app</body></html>')
  })
  const gw = await startGateway({ targetPort: upstream.port }, true)
  try {
    const cookie = cookieOf(await login(gw.port))
    const page = await request(gw.port, 'GET', '/', { headers: { cookie, 'accept-language': locale } })
    assert.equal(page.status, 200)
    const script = extractBarScript(page.body)
    assert.ok(script, '注入脚本应存在')
    return { script, gw, upstream }
  } catch (err) {
    gw.stop()
    await upstream.close()
    throw err
  }
}

test('注入悬浮栏脚本可执行，按钮文案随语言（回归：L is not defined）', async () => {
  const cases = [['zh', ['改密', '退出']], ['en', ['Password', 'Sign out']]]
  for (const [locale, expected] of cases) {
    const { script, gw, upstream } = await loadBarScript(locale)
    try {
      assert.doesNotMatch(script, /JSON\.stringify\(L\(/, '不得残留服务端闭包 L 的调用')
      const dom = makeDom(async () => ({ json: async () => ({}) }))
      assert.doesNotThrow(() => vm.runInNewContext(script, dom), '注入脚本执行不得抛错')
      const labels = dom.made.filter((el) => /^dsh-gw-/.test(el.id) && el.id !== 'dsh-gw-bar').map((el) => el.textContent)
      assert.deepEqual(labels, expected)
    } finally {
      gw.stop()
      await upstream.close()
    }
  }
})

test('改密成功文案带吊销会话数量，不出现 undefined', async () => {
  const { script, gw, upstream } = await loadBarScript('zh')
  try {
    const dom = makeDom(async () => ({ json: async () => ({ ok: true, revoked: 2 }) }))
    vm.runInNewContext(script, dom)
    dom.made.find((el) => el.id === 'dsh-gw-changepw-btn').onclick()
    const inputs = dom.made.filter((el) => el.type === 'password')
    assert.equal(inputs.length, 3, '改密对话框三个输入框')
    assert.deepEqual(inputs.map((el) => el.dataset.field), ['old-password', 'new-password', 'new-password2'])
    inputs[0].value = 'old-password'
    inputs[1].value = 'new-password-1'
    inputs[2].value = 'new-password-1'
    dom.made.find((el) => el.textContent === '确认修改').onclick()
    await new Promise((resolve) => setTimeout(resolve, 30))
    const message = dom.made.find((el) => /修改成功/.test(el.textContent))
    assert.ok(message, '应有改密成功提示')
    assert.match(message.textContent, /已下线其他会话 2 个/)
    assert.doesNotMatch(message.textContent, /undefined/)
  } finally {
    gw.stop()
    await upstream.close()
  }
})
