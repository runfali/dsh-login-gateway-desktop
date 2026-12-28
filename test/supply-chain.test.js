/**
 * 供应链约束的守护测试（可执行的不变量，不是文档口号）。
 *
 * 约束来源（发哥 2026-09-10 提出，与 dsh 社区对插件作者的建议一致）：
 *   1. 插件不得依赖任何 npm 安装脚本（preinstall/install/postinstall/prepare…）
 *   2. 不得引入 node-gyp / 原生扩展（binding.gyp / *.node）
 *   3. 能预编译的产物一律随包提交，安装期零构建
 *
 * 本仓当前天然满足（零依赖 + 纯 ESM + 手写预编译 client bundle），这组用例把
 * 「天然满足」变成「不可回退」：任何未来改动引入脚本/原生/构建期依赖都会在此炸出。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))

/** npm 会在安装/发布各时机自动执行的生命周期钩子——全部禁止。 */
const FORBIDDEN_LIFECYCLE = [
  'preinstall', 'install', 'postinstall',
  'prepublish', 'prepublishOnly', 'prepare',
  'prepack', 'postpack',
]

/** 递归列出仓库内（跳过 node_modules/.git）的所有文件。 */
function listFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'graphify-out' || name === '.code-review-graph') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) listFiles(full, out)
    else out.push(full)
  }
  return out
}

test('禁止安装脚本：package.json 不得声明任何 npm 生命周期钩子', () => {
  const scripts = pkg.scripts ?? {}
  const hits = FORBIDDEN_LIFECYCLE.filter((hook) => hook in scripts)
  assert.deepEqual(hits, [], `出现被禁的生命周期脚本：${hits.join(', ')}`)
  // 只允许与安装无关的开发期脚本
  const allowed = new Set(['test'])
  const unexpected = Object.keys(scripts).filter((k) => !allowed.has(k))
  assert.deepEqual(unexpected, [], `未在允许清单内的 scripts：${unexpected.join(', ')}（新增前请确认它不在安装期执行）`)
})

test('零运行时依赖：不得有 dependencies/optionalDependencies；peerDependencies 只允许 @deepseek-ai/dsh 兼容声明', () => {
  // 0.1.7 起 dsh 在安装期与启动期都会用 peerDependencies 做兼容校验（安装 preflight +
  // 启动 preflight 均只认 @deepseek-ai/dsh* 的 peer），因此兼容区间必须走 peerDependencies。
  assert.equal(pkg.dependencies ?? undefined, undefined, '不得有 dependencies')
  assert.equal(pkg.optionalDependencies ?? undefined, undefined, '不得有 optionalDependencies')
  assert.equal(pkg.bundleDependencies ?? undefined, undefined)
  const peers = pkg.peerDependencies ?? {}
  const keys = Object.keys(peers)
  assert.deepEqual(keys, ['@deepseek-ai/dsh'], 'peerDependencies 只允许声明 @deepseek-ai/dsh 的兼容区间')
  assert.equal(typeof peers['@deepseek-ai/dsh'], 'string')
  // 运行时零依赖的本质不变：peer 只是兼容声明，不会带来任何被 require 的第三方包
})

test('禁止 gyp / 原生扩展：无 binding.gyp、无 .node 产物、无 node-gyp 依赖', () => {
  assert.equal(pkg.gypfile ?? undefined, undefined, '不得声明 gypfile')
  const files = listFiles(root)
  const offenders = files.filter((f) => /(^|\/)binding\.gyp$|\.node$|\.gyp$|\.dll$|\.so$/.test(f))
  assert.deepEqual(offenders.map((f) => path.relative(root, f)), [], '存在原生扩展或 gyp 配置')
  // 源码里不得出现原生加载 / 构建期调用
  const srcFiles = files.filter((f) => /\.(js|mjs|cjs|json|ya?ml)$/.test(f) && !f.includes(`${path.sep}test${path.sep}`))
  const bad = []
  for (const f of srcFiles) {
    const text = readFileSync(f, 'utf8')
    if (/node-gyp|nodeGyp|\bdlopen\b|process\.dlopen|gypfile/.test(text)) bad.push(path.relative(root, f))
  }
  assert.deepEqual(bad, [], '源码中出现原生构建痕迹')
})

test('安装期零构建：不引用任何第三方包，全部 import 来自 node: 内置或相对路径', () => {
  const srcDirs = ['src', 'lib', 'bin']
  const offenders = []
  for (const dir of srcDirs) {
    for (const f of listFiles(path.join(root, dir))) {
      if (!/\.(js|mjs)$/.test(f)) continue
      const text = readFileSync(f, 'utf8')
      // 匹配 import ... from 'x' / import('x') / require('x')
      const specs = [
        ...text.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g),
        ...text.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
        ...text.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
      ].map((m) => m[1])
      for (const s of specs) {
        if (s.startsWith('node:') || s.startsWith('./') || s.startsWith('../')) continue
        offenders.push(`${path.relative(root, f)} → ${s}`)
      }
    }
  }
  assert.deepEqual(offenders, [], '出现外部模块引用（会带来依赖树与安装脚本案）')
})

test('client bundle 是随包提交的预编译产物：零 require，且注册 id 等于包名', () => {
  const bundle = readFileSync(path.join(root, 'lib/client.js'), 'utf8')
  assert.equal(bundle.includes('require('), false, 'client bundle 不得 require 外部模块')
  assert.match(bundle, new RegExp(`id: "${pkg.name}"`), '工厂 id 必须等于包名')
  // 产物内联进包，安装期不需要任何构建步骤
  assert.equal(typeof pkg.scripts?.build, 'undefined', '不得存在 build 脚本（产物随包提交）')
})

test('发布面（files 字段）只含运行所需与说明文件，不含内部文档', () => {
  const files = pkg.files ?? []
  for (const required of ['bin', 'src', 'lib', 'cordis.patch.yml', 'README.md', 'LICENSE']) {
    assert.ok(files.includes(required), `files 必须包含 ${required}`)
  }
  assert.ok(!files.includes('docs'), '内部文档（docs/）不得随包发布')
  assert.ok(!files.includes('test'), '测试不随包发布')
})

test('.gitignore 忽略内部文档目录', () => {
  const ignore = readFileSync(path.join(root, '.gitignore'), 'utf8')
  assert.match(ignore, /^docs\/$/m, 'docs/ 必须被 git 忽略（内部审计与调研文档不外发）')
})

test('npm 包版本与宿主兼容区间解耦：独立语义化版本，声明只覆盖 0.4 线并拒绝 0.5 预发布', () => {
  const range = pkg.engines?.dsh
  assert.ok(typeof range === 'string' && range.length > 0, '必须声明顶层 engines.dsh（0.4 宿主只读 manifest.engines.dsh）')
  assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'package.json version 必须是合法 semver')
  assert.equal(pkg.version, '0.1.2', '本次 0.4 适配版本为 0.1.2')
  // 上界 <0.5.0-0（semver 里 0.5.0 的最小预发布）而不是 <0.5.0：后者在宿主闸
  // includePrerelease:true 下会放行 0.5.0-alpha.0 / 0.5.0-rc.1。
  assert.equal(range, '>=0.4.0-alpha.0 <0.5.0-0', 'engines 必须覆盖 0.4.0 预发布与 0.4.x 正式版，并拒绝 0.5 预发布/正式版')
  // dsh 0.4 的 evaluatePluginCompatibility（app.asar 内 dsh-app-boot）：manifest.engines.dsh 存在时只读它，
  // peerDependencies 被忽略；只有没有 engines.dsh 时才逐个检查 @deepseek-ai/dsh* peer。
  // 两个字段保持逐字一致，pnpm 严格模式与宿主闸对 0.5（含预发布）都拒绝。
  assert.equal(
    pkg.peerDependencies['@deepseek-ai/dsh'], range,
    'peerDependencies["@deepseek-ai/dsh"] 必须与顶层 engines.dsh 逐字一致',
  )
})

test('dsh 宿主兼容判定：复刻 0.4 evaluatePluginCompatibility（engines 优先、否则全部 dsh peer）', () => {
  // 判定逻辑复刻 app.asar 内 dsh-app-boot/lib/index.js:1398-1446：
  //   - 自有 engines.dsh 存在：只读它（必须是字符串），符合则 {}，否则 { 'engines.dsh': range }
  //   - 否则遍历 peerDependencies 中名称为 @deepseek-ai/dsh 或 @deepseek-ai/dsh-* 的条目，
  //     每个都要满足；workspace:^ / ~ / * 视为当前 runtime
  //   - satisfies 一律带 includePrerelease:true（宿主闸）
  // 同时实现 pnpm 安装期的严格模式（不带 includePrerelease），用于核对支持口径。
  // 自实现 semver 子集只支持本仓声明的「>=X <Y」析取式，改成其它形状会报红。
  const parse = (v) => {
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(v)
    if (!m) throw new Error(`无法解析版本：${v}`)
    return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ?? null }
  }
  const cmp = (a, b) => {
    for (const k of ['major', 'minor', 'patch']) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1
    if (a.pre === b.pre) return 0
    if (a.pre === null) return 1
    if (b.pre === null) return -1
    const an = a.pre.split('.'), bn = b.pre.split('.')
    for (let i = 0; i < Math.max(an.length, bn.length); i++) {
      const x = an[i], y = bn[i]
      if (x === undefined) return -1
      if (y === undefined) return 1
      const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y)
      if (nx && ny) { if (+x !== +y) return +x < +y ? -1 : 1; continue }
      if (nx !== ny) return nx ? -1 : 1
      if (x !== y) return x < y ? -1 : 1
    }
    return 0
  }
  const satisfies = (runtime, range, { includePrerelease = false } = {}) => {
    // 宿主 semver.satisfies 对非法/空区间返回 false；workspace: 只允许出现在 peer 且由调用方替换为 runtime
    if (typeof range !== 'string' || range.trim() === '' || range.includes('workspace:')) return false
    const ver = parse(runtime)
    return range.split('||').some((clause) => {
      const parts = clause.trim().split(/\s+/).filter(Boolean)
      let ok = true
      let sawPrereleaseBoundOfSameTuple = false
      for (const part of parts) {
        let op = null, bound = null
        if (part.startsWith('>=')) { op = '>='; bound = part.slice(2) }
        else if (part.startsWith('<=')) { op = '<='; bound = part.slice(2) }
        else if (part.startsWith('<')) { op = '<'; bound = part.slice(1) }
        else if (part.startsWith('>')) { op = '>'; bound = part.slice(1) }
        else throw new Error(`不支持的区间片段（守护需同步更新）：${part}`)
        const b = parse(bound)
        const c = cmp(ver, b)
        if (op === '>=' && c < 0) ok = false
        if (op === '<' && c >= 0) ok = false
        if (op === '<=' && c > 0) ok = false
        if (op === '>' && c <= 0) ok = false
        // 严格模式：runtime 是预发布时，区间内必须出现同元组的预发布边界
        if (b.pre !== null && b.major === ver.major && b.minor === ver.minor && b.patch === ver.patch) {
          sawPrereleaseBoundOfSameTuple = true
        }
      }
      if (!includePrerelease && ver.pre !== null && !sawPrereleaseBoundOfSameTuple) return false
      return ok
    })
  }
  const satisfiesHost = (runtime, range) => typeof range === 'string' && range.trim() !== '' && satisfies(runtime, range, { includePrerelease: true })
  const unmetRequirements = (fields, runtime) => {
    const engines = Object.hasOwn(fields, 'engines') && fields.engines !== null && typeof fields.engines === 'object' ? fields.engines : {}
    if (Object.hasOwn(engines, 'dsh')) {
      const range = engines.dsh
      return satisfiesHost(runtime, range) ? {} : { 'engines.dsh': range }
    }
    if (!Object.hasOwn(fields, 'peerDependencies')) return {}
    const unmet = {}
    for (const [name, range] of Object.entries(fields.peerDependencies ?? {})) {
      if (name !== '@deepseek-ai/dsh' && !name.startsWith('@deepseek-ai/dsh-')) continue
      // workspace:^ / ~ / * 视为当前 runtime（runtime 本身是合法 semver，必满足自身）
      if (['workspace:^', 'workspace:~', 'workspace:*'].includes(range)) continue
      if (!satisfiesHost(runtime, range)) unmet[name] = range
    }
    return unmet
  }

  const range = pkg.engines.dsh
  assert.equal(range, '>=0.4.0-alpha.0 <0.5.0-0')
  // 当前桌面运行时（app.asar 内 dsh/package.json 实测 0.4.0-rc.1）
  const acceptedHost = ['0.4.0-alpha.0', '0.4.0-alpha.1', '0.4.0-beta.1', '0.4.0-rc.1', '0.4.0', '0.4.1-rc.1', '0.4.1', '0.4.2', '0.4.99', '0.4.99-beta.1']
  // pnpm 严格模式只允许同元组预发布（下界 0.4.0）与 0.4.x 正式版；0.4.1-rc.* 等会被安装期拒绝
  const acceptedStrict = ['0.4.0-alpha.0', '0.4.0-alpha.1', '0.4.0-beta.1', '0.4.0-rc.1', '0.4.0', '0.4.1', '0.4.2', '0.4.99']
  // 0.5 正式版与全部 0.5 预发布、以及 0.3.x 及更早：严格模式与宿主闸都拒绝
  const rejectedBoth = ['0.5.0-alpha.0', '0.5.0-beta.1', '0.5.0-rc.1', '0.5.0', '0.5.0-0', '0.5.1', '1.0.0', '0.4.0-0', '0.3.0', '0.3.0-rc.1', '0.3.0-alpha.0', '0.2.2-rc.1', '0.2.2', '0.1.8', '0.1.7-rc.2', '0.1.1']
  for (const rt of acceptedHost) assert.equal(satisfies(rt, range, { includePrerelease: true }), true, `宿主闸应接受 dsh ${rt}`)
  for (const rt of acceptedStrict) assert.equal(satisfies(rt, range), true, `pnpm 严格模式应接受 dsh ${rt}`)
  for (const rt of ['0.4.1-rc.1', '0.4.99-beta.1']) assert.equal(satisfies(rt, range), false, `pnpm 严格模式应拒绝非 0.4.0 元组的预发布 dsh ${rt}`)
  for (const rt of rejectedBoth) {
    assert.equal(satisfies(rt, range), false, `pnpm 严格模式应拒绝 dsh ${rt}`)
    assert.equal(satisfies(rt, range, { includePrerelease: true }), false, `宿主闸（includePrerelease）应拒绝 dsh ${rt}`)
  }

  // 宿主闸模型：有 engines.dsh 只读它，peer 不参与
  assert.deepEqual(unmetRequirements(pkg, '0.4.0-rc.1'), {})
  for (const rt of rejectedBoth) {
    assert.deepEqual(unmetRequirements(pkg, rt), { 'engines.dsh': range }, `宿主闸应只按 engines.dsh 判 dsh ${rt} 不满足`)
  }
  assert.deepEqual(
    unmetRequirements({ engines: { dsh: range }, peerDependencies: { '@deepseek-ai/dsh': '>=9.0.0' } }, '0.4.0'),
    {},
    '有 engines.dsh 时 peer 必须被忽略（即使 peer 不满足）',
  )
  assert.deepEqual(
    unmetRequirements({ engines: { dsh: range }, peerDependencies: { '@deepseek-ai/dsh': '>=0.0.1' } }, '0.3.0'),
    { 'engines.dsh': range },
    '有 engines.dsh 时 peer 必须被忽略（即使 peer 满足）',
  )
  // 无 engines.dsh：回退读全部 @deepseek-ai/dsh* peer
  assert.deepEqual(unmetRequirements({ peerDependencies: { '@deepseek-ai/dsh': range } }, '0.4.0'), {})
  assert.deepEqual(
    unmetRequirements({ peerDependencies: { '@deepseek-ai/dsh': range } }, '0.5.0-alpha.0'),
    { '@deepseek-ai/dsh': range },
    '无 engines 时 0.5 预发布同样被宿主闸拒绝',
  )
  assert.deepEqual(
    unmetRequirements({ peerDependencies: { '@deepseek-ai/dsh': range, '@deepseek-ai/dsh-web-app': '>=9.0.0', react: '>=0' } }, '0.4.0'),
    { '@deepseek-ai/dsh-web-app': '>=9.0.0' },
    '无 engines 时检查全部 @deepseek-ai/dsh* peer，非 dsh peer 忽略',
  )
  assert.deepEqual(
    unmetRequirements({ peerDependencies: { '@deepseek-ai/dsh': 'workspace:*' } }, '0.4.1-rc.1'),
    {},
    'workspace:* peer 视为当前 runtime（宿主闸 includePrerelease 下预发布 runtime 也满足）',
  )
  assert.deepEqual(
    unmetRequirements({ engines: { dsh: 'workspace:*' } }, '0.4.0'),
    { 'engines.dsh': 'workspace:*' },
    'engines.dsh 不接受 workspace: 协议（按不满足处理）',
  )
})
