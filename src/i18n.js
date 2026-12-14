/**
 * 国际化（i18n）：中/英双语词典 + 语言解析，默认中文。
 *
 * 语言优先级（resolveLocale）：配置 locale > dsh_gw_locale Cookie >
 * Accept-Language（只认 en*，其余回落中文——本插件只交付双语，未知语言默认中文）> 'zh'。
 * Cookie 只是「浏览器偏好」：服务端显式配置（cfg.locale）时恒胜出，
 * 不被 Cookie 覆盖——管理员把语言钉死在配置里就不该被单个浏览器改掉。
 */

export const LOCALE_COOKIE = 'dsh_gw_locale'
export const SUPPORTED_LOCALES = ['zh', 'en']

const ZH = {
  titleLogin: '登录 - dsh',
  subLogin: '登录以访问您的智能体工作台',
  username: '用户名',
  usernamePlaceholder: '请输入用户名',
  password: '密码',
  passwordPlaceholder: '请输入密码',
  loginButton: '登 录',
  foot: 'DeepSeek Harness · 一切皆插件',
  titleSetup: '初始化设置 - dsh',
  subSetup: '首次使用请先创建管理员账号。一次性令牌显示在启动日志中，请先登录服务器查看。',
  setupToken: '一次性令牌',
  setupTokenPlaceholder: '请输入一次性令牌',
  passwordMin8: '密码（至少 8 位）',
  confirmPassword: '确认密码',
  confirmPasswordPlaceholder: '请再次输入密码',
  setupButton: '完成设置',
  langSwitch: 'EN',
  networkError: '网络错误，请重试',
  loginFailedFallback: '登录失败，请稍后重试',
  setupFailedFallback: '设置失败，请重试',
  internalError: '内部错误',
  tooFrequent: '尝试过于频繁，请一分钟后再试',
  invalidJson: '请求体不是有效的 JSON',
  lockedAccount: '该账号已被临时锁定，请稍后再试',
  lockedTooMany: (m) => `失败次数过多，已锁定 ${m} 分钟，请稍后再试`,
  badCredentials: (n) => `用户名或密码错误，剩余可尝试次数：${n}`,
  setupLocked: (m) => `尝试次数过多，已锁定 ${m} 分钟，请稍后再试`,
  failWithRemaining: (why, n) => `${why}，剩余可尝试次数：${n}`,
  setupTokenIncorrect: '一次性令牌不正确',
  usernameEmpty: '用户名不能为空',
  usernameTooLong: '用户名长度不能超过 64 个字符',
  passwordTooShort: '密码长度至少 8 位',
  passwordsMismatch: '两次输入的密码不一致',
  changePwLocked: (m) => `改密尝试次数过多，已锁定 ${m} 分钟，请稍后再试`,
  currentPasswordIncorrect: (n) => `当前密码不正确，剩余可尝试次数：${n}`,
  newPasswordTooShort: '新密码长度至少 8 位',
  newPasswordTooLong: '新密码过长',
  newPasswordsMismatch: '两次输入的新密码不一致',
  newPasswordSameAsOld: '新密码不能与当前密码相同',
  onlyPost: '仅支持 POST',
  onlyGetPost: '仅支持 GET / POST',
  onlyGetHead: '仅支持 GET / HEAD',
  localePinned: '界面语言已由服务端配置固定，无法在页面切换',
  notInitialized: '登录门卫尚未初始化，请先访问 /setup 完成设置',
  setupDone: '初始化已完成，设置入口已关闭',
  sessionExpired: '登录已失效，请刷新页面或重新访问 / 登录',
  notLoggedIn: '未登录，请先访问 / 登录',
  settingsFileMissing: '配置文件不存在',
  settingsFileReadFailed: '读取配置文件失败',
  // auth.js 校验消息（以 key 返回，调用方翻译）
  usernameTrim: '用户名首尾不能有空格',
  usernameWhitespace: '用户名不能包含空白字符',
  usernameControl: '用户名不能包含控制字符',
  usernameChars: '用户名只能包含中英文、数字与 . _ - @ +',
  passwordCommon: '密码过于常见，容易被字典爆破，请更换',
  passwordNumeric: '密码不能是纯数字',
  passwordRepeated: '密码不能由同一字符重复组成',
  // proxy.js 注入脚本（改密/退出悬浮条）
  injChangePassword: '修改密码',
  injCurrentPassword: '当前密码',
  injNewPassword: '新密码（至少8位）',
  injConfirmNewPassword: '确认新密码',
  injCancel: '取消',
  injConfirmChange: '确认修改',
  injFillAll: '请填写完整',
  injMismatch: '两次输入的新密码不一致',
  injChanged: '修改成功',
  injRevokedOthers: (n) => `，已下线其他会话 ${n} 个`,
  injFailed: '修改失败，请重试',
  injNetworkError: '网络错误，请重试',
  injChangePw: '改密',
  injLogout: '退出',
  injConfirmLogout: '确定退出登录吗？',
}

const EN = {
  titleLogin: 'Sign in - dsh',
  subLogin: 'Sign in to access your agent workspace',
  username: 'Username',
  usernamePlaceholder: 'Enter your username',
  password: 'Password',
  passwordPlaceholder: 'Enter your password',
  loginButton: 'Sign in',
  foot: 'DeepSeek Harness · Everything is a plugin',
  titleSetup: 'Initial setup - dsh',
  subSetup: 'Create the administrator account first. The one-time setup token is shown in the server startup log.',
  setupToken: 'One-time token',
  setupTokenPlaceholder: 'Enter the one-time token',
  passwordMin8: 'Password (at least 8 characters)',
  confirmPassword: 'Confirm password',
  confirmPasswordPlaceholder: 'Enter the password again',
  setupButton: 'Complete setup',
  langSwitch: '中文',
  networkError: 'Network error, please retry',
  loginFailedFallback: 'Sign-in failed, please try again later',
  setupFailedFallback: 'Setup failed, please retry',
  internalError: 'Internal error',
  tooFrequent: 'Too many attempts, please try again in a minute',
  invalidJson: 'Request body is not valid JSON',
  lockedAccount: 'This account is temporarily locked, please try again later',
  lockedTooMany: (m) => `Too many failed attempts, locked for ${m} minutes, please try again later`,
  badCredentials: (n) => `Incorrect username or password, attempts remaining: ${n}`,
  setupLocked: (m) => `Too many attempts, locked for ${m} minutes, please try again later`,
  failWithRemaining: (why, n) => `${why}, attempts remaining: ${n}`,
  setupTokenIncorrect: 'Incorrect one-time token',
  usernameEmpty: 'Username is required',
  usernameTooLong: 'Username must be at most 64 characters',
  passwordTooShort: 'Password must be at least 8 characters',
  passwordsMismatch: 'The two passwords do not match',
  changePwLocked: (m) => `Too many change-password attempts, locked for ${m} minutes, please try again later`,
  currentPasswordIncorrect: (n) => `Incorrect current password, attempts remaining: ${n}`,
  newPasswordTooShort: 'New password must be at least 8 characters',
  newPasswordTooLong: 'New password is too long',
  newPasswordsMismatch: 'The two new passwords do not match',
  newPasswordSameAsOld: 'New password must differ from the current password',
  onlyPost: 'POST only',
  onlyGetPost: 'GET / POST only',
  onlyGetHead: 'GET / HEAD only',
  localePinned: 'The interface language is fixed by server configuration and cannot be switched here',
  notInitialized: 'Gateway not initialized yet, please visit /setup first',
  setupDone: 'Setup already completed, the setup entry is closed',
  sessionExpired: 'Session expired, please refresh or revisit / to sign in',
  notLoggedIn: 'Not signed in, please visit / to sign in',
  settingsFileMissing: 'Settings file not found',
  settingsFileReadFailed: 'Failed to read the settings file',
  usernameTrim: 'Username must not start or end with spaces',
  usernameWhitespace: 'Username must not contain whitespace',
  usernameControl: 'Username must not contain control characters',
  usernameChars: 'Username may only contain letters, digits and . _ - @ +',
  passwordCommon: 'This password is too common and easy to brute-force, please choose another',
  passwordNumeric: 'Password must not be all digits',
  passwordRepeated: 'Password must not repeat a single character',
  injChangePassword: 'Change password',
  injCurrentPassword: 'Current password',
  injNewPassword: 'New password (at least 8 characters)',
  injConfirmNewPassword: 'Confirm new password',
  injCancel: 'Cancel',
  injConfirmChange: 'Confirm change',
  injFillAll: 'Please fill in all fields',
  injMismatch: 'The two new passwords do not match',
  injChanged: 'Password changed',
  injRevokedOthers: (n) => `, signed out ${n} other session(s)`,
  injFailed: 'Change failed, please retry',
  injNetworkError: 'Network error, please retry',
  injChangePw: 'Password',
  injLogout: 'Sign out',
  injConfirmLogout: 'Sign out now?',
}

export const MESSAGES = { zh: ZH, en: EN }

/** 归一化任意语言标签：en* -> 'en'，zh* -> 'zh'，其余（含空/未知）-> null（不表态）。 */
export function normalizeLocale(value) {
  const v = String(value ?? '').trim().toLowerCase()
  if (!v) return null
  if (v.startsWith('en')) return 'en'
  if (v.startsWith('zh')) return 'zh'
  return null
}

export function isSupportedLocale(value) { return value === 'zh' || value === 'en' }

/** 配置里的 locale：只认 'zh'/'en' 字面（含大小写/空白容错），其余视为未配置。 */
export function localeFromConfig(value) { return isSupportedLocale(value) ? value : normalizeLocale(value) }

/** 从 Cookie 头里读 dsh_gw_locale（只认受支持的值）。 */
export function localeFromCookie(cookieHeader) {
  for (const part of String(cookieHeader ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i >= 0 && part.slice(0, i).trim() === LOCALE_COOKIE) {
      let decoded = part.slice(i + 1).trim()
      try { decoded = decodeURIComponent(decoded) } catch { /* 畸形 % 序列：按原样归一化 */ }
      const v = normalizeLocale(decoded)
      if (v) return v
    }
  }
  return null
}

/** 解析 Accept-Language：按 q 值降序取首个能识别（en/zh）的语言；都没有则默认中文。 */
export function localeFromAcceptLanguage(header) {
  const parts = String(header ?? '')
    .split(',')
    .map((seg) => {
      const [tag, q] = seg.split(';')
      const qv = Number((q ?? '').trim().replace(/^q=/, ''))
      return { tag: (tag ?? '').trim(), q: Number.isFinite(qv) && qv > 0 ? qv : 1 }
    })
    .filter((p) => p.tag && p.q > 0)
    .sort((a, b) => b.q - a.q)
  for (const p of parts) {
    const loc = normalizeLocale(p.tag)
    if (loc) return loc
  }
  return 'zh'
}

/**
 * 解析本次请求语言。优先级：显式配置 > Cookie > Accept-Language > 'zh'。
 * @param {{ configLocale?: string|null, cookieHeader?: string|null, acceptLanguage?: string|null }} opts
 */
export function resolveLocale({ configLocale = null, cookieHeader = null, acceptLanguage = null } = {}) {
  const fromConfig = localeFromConfig(configLocale)
  if (fromConfig) return fromConfig
  const fromCookie = localeFromCookie(cookieHeader)
  if (fromCookie) return fromCookie
  return localeFromAcceptLanguage(acceptLanguage)
}

/** 取词：messages[key]，函数型文案自动调用；缺 key 回落中文原文（开发期防漏翻静默空串）。 */
export function t(locale, key, ...args) {
  const dict = MESSAGES[locale] ?? ZH
  const v = dict[key] ?? ZH[key] ?? key
  return typeof v === 'function' ? v(...args) : v
}
