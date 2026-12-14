/**
 * dsh-login-gateway-desktop 首次启动引导页（DeepSeek 品牌蓝方案，与登录页同风格，单文件内联 CSS/JS）。
 * 字段：一次性令牌、用户名、密码、确认密码；fetch POST /setup，
 * 成功跳转 /（登录页），失败在页内显示服务端错误。
 * 双语：locale 由服务端按 resolveLocale 解析后传入（默认 zh）；右上角语言切换经
 * /__gateway/locale 端点写 dsh_gw_locale Cookie 后整页刷新。
 */
import { t } from './i18n.js'

function esc(s) {
  return String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

export function setupPageHtml(locale = 'zh', { pinned = false } = {}) {
  const L = (k) => esc(t(locale, k))
  const langAttr = locale === 'en' ? 'en' : 'zh-CN'
  const other = locale === 'en' ? 'zh' : 'en'
  // 同登录页：配置钉死语言时不渲染切换入口。
  const switchButton = pinned
    ? ''
    : `<button type="button" class="lang-switch" id="lang-switch" data-locale="${other}">${L('langSwitch')}</button>`
  return `<!doctype html>
<html lang="${langAttr}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${L('titleSetup')}</title>
<style>
:root { color-scheme: dark; }
* { box-sizing: border-box; }
body {
  margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
  background:
    radial-gradient(900px 500px at 20% -10%, rgba(77, 107, 254, 0.22) 0%, transparent 60%),
    radial-gradient(700px 400px at 90% 110%, rgba(77, 107, 254, 0.12) 0%, transparent 55%),
    #010102;
  color: #f7f8f8;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
}
.card {
  width: min(92vw, 400px); background: rgba(15, 16, 17, 0.94);
  border: 1px solid rgba(77, 107, 254, 0.25); border-radius: 16px; padding: 44px 38px 38px;
  backdrop-filter: blur(12px); box-shadow: 0 24px 80px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.02) inset;
  position: relative;
}
.lang-switch {
  position: absolute; top: 14px; right: 16px; padding: 4px 12px; font-size: 12px;
  color: #8a8f98; background: transparent; border: 1px solid #2a2c33; border-radius: 999px;
  width: auto; margin-top: 0; letter-spacing: 0; text-indent: 0; box-shadow: none; cursor: pointer;
}
.lang-switch:hover { color: #f7f8f8; border-color: #4D6BFE; transform: none; }
.brand { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
.logo {
  width: 34px; height: 34px; border-radius: 9px; display: flex; align-items: center; justify-content: center;
  background: linear-gradient(135deg, #4D6BFE 0%, #6a5fc1 100%); font-weight: 700; font-size: 15px; color: #fff;
  box-shadow: 0 4px 16px rgba(77, 107, 254, 0.4);
}
.brand-name { font-size: 17px; font-weight: 600; letter-spacing: -0.3px; }
.brand-name em { font-style: normal; color: #4D6BFE; }
.sub { margin: 0 0 30px; font-size: 13px; color: #8a8f98; line-height: 1.6; }
label { display: block; font-size: 13px; color: #d0d6e0; margin-bottom: 16px; }
input {
  width: 100%; margin-top: 7px; padding: 11px 13px; font-size: 14px; color: #f7f8f8;
  background: #141516; border: 1px solid #2a2c33; border-radius: 10px; outline: none;
  transition: border-color 0.2s, box-shadow 0.2s;
}
input::placeholder { color: #565b66; }
input:focus { border-color: #4D6BFE; box-shadow: 0 0 0 3px rgba(77, 107, 254, 0.18); }
button {
  width: 100%; margin-top: 8px; padding: 13px; font-size: 16px; font-weight: 400; letter-spacing: 6px; text-indent: 6px;
  color: #fff; background: linear-gradient(135deg, #3d5af0 0%, #2f49c8 100%); border: none; border-radius: 10px;
  cursor: pointer; transition: transform 0.15s, box-shadow 0.2s;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.4);
}
button:hover { transform: translateY(-1px); box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5); }
button:active { transform: translateY(0); }
button:disabled { opacity: 0.5; cursor: default; transform: none; }
.foot { margin-top: 22px; text-align: center; font-size: 12px; color: #565b66; }
.error { min-height: 18px; margin: 12px 0 0; font-size: 13px; color: #ff6363; }
</style>
</head>
<body>
<main class="card">
  ${switchButton}
  <div class="brand">
    <div class="logo">d</div>
    <div class="brand-name">deepseek <em>harness</em></div>
  </div>
  <p class="sub">${L('subSetup')}</p>
  <form id="setup-form" autocomplete="off">
    <label>${L('setupToken')}
      <input id="token" name="token" placeholder="${L('setupTokenPlaceholder')}" autocomplete="off" required>
    </label>
    <label>${L('username')}
      <input id="username" name="username" placeholder="${L('usernamePlaceholder')}" autocomplete="off" maxlength="64" required>
    </label>
    <label>${L('passwordMin8')}
      <input id="password" name="password" type="password" placeholder="${L('passwordPlaceholder')}" autocomplete="new-password" required>
    </label>
    <label>${L('confirmPassword')}
      <input id="password2" name="password2" type="password" placeholder="${L('confirmPasswordPlaceholder')}" autocomplete="new-password" required>
    </label>
    <button type="submit">${L('setupButton')}</button>
  </form>
  <p class="foot">${L('foot')}</p>
</main>
<script>
const form = document.getElementById('setup-form')
const btn = form.querySelector('button[type=submit]')

// 语言切换：写 dsh_gw_locale Cookie 后整页刷新（服务端按 Cookie 出对应语言）
const switcher = document.getElementById('lang-switch') // 钉死语言时不渲染
if (switcher) switcher.addEventListener('click', async () => {
  const target = switcher.dataset.locale
  try { await fetch('/__gateway/locale?lang=' + target, { method: 'POST' }) } catch { /* 忽略：reload 仍会按旧语言重绘 */ }
  window.location.reload()
})

// error 占位不写死在 HTML：出错时才动态创建 p#error.error[role=alert] 插入表单后
function showError(msg) {
  let el = document.getElementById('error')
  if (!el) {
    el = document.createElement('p')
    el.id = 'error'
    el.className = 'error'
    el.setAttribute('role', 'alert')
    form.after(el)
  }
  el.textContent = msg
}
function clearError() {
  const el = document.getElementById('error')
  if (el) el.textContent = ''
}
form.addEventListener('submit', async (e) => {
  e.preventDefault()
  clearError()
  btn.disabled = true
  try {
    const res = await fetch('/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token: document.getElementById('token').value.trim(),
        username: document.getElementById('username').value.trim(),
        password: document.getElementById('password').value,
        password2: document.getElementById('password2').value,
      }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok && data.ok) window.location.href = '/'
    else showError(data.error || ${JSON.stringify(t(locale, 'setupFailedFallback'))})
  } catch {
    showError(${JSON.stringify(t(locale, 'networkError'))})
  } finally {
    btn.disabled = false
  }
})
</script>
</body>
</html>`
}
