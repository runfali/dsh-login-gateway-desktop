# Changelog

本文件从 `0.1.7-rc.2` 起记录；更早的开发线见 `git log`。

**两条版本线**（2026-12-14 起解耦）：

- **git tag** = 所适配的 dsh 宿主版本（`v0.3.0-rc.1` …），对齐官方发布里程碑；
- **npm 版本** = `package.json` 的 `version`，本插件自己的语义化版本（`0.1.0` 起独立演进）。

下面按 npm 版本记录；两条线还共用一个号的历史里程碑单列在末尾。

## 0.1.2 — 2026-12-27

适配 dsh 桌面端 **0.4.0-rc.1**，只支持 0.4.x 线（旧宿主线不再支持）。

- **兼容声明收窄并修正字段位置**：区间改为 `>=0.4.0-alpha.0 <0.5.0-0`，`peerDependencies["@deepseek-ai/dsh"]` 逐字一致；同时把区间从旧的无消费者嵌套字段 `dsh.engines.dsh` 移到**顶层 `engines.dsh`**——0.4 的 `dsh-app-boot` `evaluatePluginCompatibility` 只读 `manifest.engines.dsh`，此前实际只靠 peer 兜底。下界是同元组预发布边界（pnpm 严格模式接受 `0.4.0` 预发布与 `0.4.x` 正式版）；上界 `<0.5.0-0` 在 pnpm 严格模式与宿主闸（`includePrerelease: true`）下都拒绝 `0.5.0` 预发布与正式版，`0.3.x` 及更早同样拒绝。
- **令牌获取只保留 0.4 路径**：`resolveDshAuth` 仅经 `webserver/entry-url` 事件取启动令牌；删除 `connection.authenticatedUrl` 旧回退（0.3 起已无此能力）。令牌交换（303 + Set-Cookie）、401 重试与登录后代理行为不变。其他 `entry-url` 监听器同步抛错（Cordis 会聚合重抛）时仍保留已收集到的令牌；`targetHost` 为 IPv6 字面量时 Host/Origin/Cookie 受众统一用带方括号的 authority。
- **客户端 bundle 精简**：保留对 `connection.isLoopback` 与 `remote.hostFacts.isLoopback` 的修正（0.4 形状不变）；删除已无意义的 `settingsScope`/`configForms` `persistence=memory`→`host` 兜底修复（0.4 的 ConfigForms 无持久化分叉）。
- **测试**：全部用例改用 `webserver/entry-url` 事件假宿主；新增「旧 connection.authenticatedUrl 不再被采信」、emit 聚合抛错仍取令牌、IPv6 authority、客户端 0.4 形状用例；删除 0.1.5/0.1.7 专属旧测试；supply-chain 版本断言重写为 0.4 线并同时建模 pnpm 严格判定与宿主 `includePrerelease` 判定（接受 0.4.0 预发布与 0.4.x 正式版，拒绝 0.5.0 预发布/正式版与 0.3.x 及更早）。`node --test` 172 通过 / 0 失败 / 0 跳过。
- **验证**：对隔离的 0.4.0-rc.1 `web` 宿主（临时 `DSH_HOME`，link 本工作树）完成端到端实测：`/setup`、`/login`、首页 `GET /` 由真实 token provider 返回 `303 + Set-Cookie: dsh-auth-*`，随后带两枚 Cookie 的首页返回带注入脚本的 `200` HTML 且 `__DSH_BOOT__` 含本插件 client 模块，`/api` 探测由 `401` 变为 `404`；`node --test` 连真实桌面宿主 `DSH_DESKTOP_HOST_PORT=9729` 共 172 通过 / 0 失败 / 0 跳过。运行中的桌面端未重启，仍加载旧 0.1.1。
- **文档**：README 中英文兼容章节更新为 0.4 说明。

## 0.1.1 — 2026-12-14

- **README 双语**：英文主版 `README.md`（顶部 `[English | 简体中文]` 切换链接，正文零中文）+ 简体中文版 `README.zh-CN.md` 双份互链；`package.json` 的 `files` 白名单新增中文版，`description` 改英文一句话定位。

## 0.1.0 — 2026-12-14

首个 npm 发布（`@runfa.li/dsh-login-gateway-desktop`），功能等同仓库里程碑 `v0.3.0-rc.1`（宿主 dsh 0.3.0-rc.1）。

- **版本解耦**：此前把宿主版本 `0.3.0-rc.1` 直接当 npm 版本发布（npm 上还留着这条号），现改为独立语义化线 `0.1.0`；git tag 继续对齐宿主版本。
- **适配 0.3.0**：令牌交换改走 `webserver` 的 `entry-url` 事件——0.3.0 起 `connection.authenticatedUrl` 不再携带启动令牌；兼容区间补 `>=0.3.0-alpha.0 <0.4.0` 段。
- **国际化**：登录页、初始化页、API 错误文案、页面内注入的改密/退出悬浮栏全部支持中文/英文，默认中文；语言判定优先级为「服务端 `locale` 配置 → `dsh_gw_locale` Cookie → `Accept-Language` → 中文」，页面右上角可切换（`POST /__gateway/locale` 只写 Cookie，不碰会话）。
- **修复（P1）**：注入悬浮栏的 12 处文案误用了 Node 侧闭包 `L`，浏览器执行时抛 `ReferenceError: L is not defined`，导致整个悬浮栏不挂载。现改为服务端按 locale 插值，并新增在 `vm` + DOM 桩中**真实执行**注入脚本的回归测试。
- **修复（P2）**：服务端把语言钉死（配置了 `locale`）时，页面仍显示语言切换按钮但点了无效。现在钉死时不渲染按钮，切换端点返回 `409` 而不是静默空操作。
- **发布形态**：包名改为 `@runfa.li/dsh-login-gateway-desktop`（scope 即 npm 账号）；挂载层 `name` 与 client bundle 的注册 id 同步改成全名；预发布版本在 npm 上打 `next` 标签。
- 全量 `node --test`：185 通过 / 0 失败。

## 历史里程碑（当时 npm 版本与 git tag 共用同一个号）

### v0.3.0-rc.1 — 2026-12-14

见上面的 `0.1.0`（同一批内容，重发为独立版本号）。

### v0.2.2-rc.1 — 2026-11-06

- 适配 dsh 0.2.2-rc.1：宿主契约逐条复核零漂移，改动只落在声明面（兼容区间、peer 依赖）与守护测试上。

### v0.2.1-rc.2 — 2026-10-19

- 适配 dsh 0.2.1-rc.2：`dsh-desktop-host` 改用 `--port 0`（随机端口），反代目标端口改为**运行时自动发现**（显式配置 > 宿主 `webServer` 实测端口 > 旧兜底值），钉死端口会让插件静默代理到空气。
- 补齐 peer 兼容段，修 3 处静默失效（发现失败时不缓存、令牌 authority 与反代目标同源取值等）。

### v0.2.0-rc.1 — 2026-09-29

- 适配 dsh 0.2.0-rc.1：兼容区间从 0.1.7 线放宽到同时覆盖 0.2.0。

### v0.1.7-rc.2 — 2026-09-27

- 版本号对齐 `v0.1.7-rc.2`；兼容区间收窄到 0.1.7 线。
- README 补 HTTPS、平台支持范围与安装说明。
