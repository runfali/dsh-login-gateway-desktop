[English](README.md) | [简体中文](README.zh-CN.md)

# dsh-login-gateway-desktop

DeepSeek Harness **桌面客户端（Electron）** 的登录门卫插件。

dsh Desktop 的宿主进程（`dsh-desktop-host` 拉起）只监听回环地址，局域网里的其他电脑
访问不到。本插件在外部再开一个入口（默认 `0.0.0.0:3082`），访问者先通过**用户名密码登录**，
登录成功后再由门卫**全量反向代理**（HTTP + WebSocket）到桌面宿主。桌面宿主自己继续只监听回环。

反代目标端口是**运行时自动发现**的（读宿主 `webServer` 的实测监听端口），不写死任何值：
0.1.x/0.2.0 的桌面宿主曾固定监听 `127.0.0.1:19387`，但**0.2.1 起 `dsh-desktop-host` 改用
`--port 0`（随机端口，本机实测 `32489`）**——钉死端口会让插件在宿主换端口后静默代理到错误目标，
表现为「登录成功但页面全白」。

零运行时依赖（只用 Node.js 内置模块），Node 22+ ESM。

> 本项目是 [dsh-login-gateway](https://github.com/runfali/dsh-login-gateway) 的**桌面端**二次开发版：
> 同一套登录墙 / 反代 / 令牌交换内核，默认部署面改成桌面宿主。两个仓库可以同时跑在同一台
> 机器的两个 profile 上——端口与数据目录都已分开。

> [!WARNING]
> **平台支持：目前仅在 Windows 上测试通过。** Linux 与 macOS 未经验证，请勿直接用于生产。
>
> 具体未覆盖的面：
> - 防火墙放行用的是 Windows 专用命令（`New-NetFirewallRule`），Linux/macOS 需自行等效配置；
> - `nativeOpenAvailable()` 的原生"在应用中打开"分支只在 Windows 上验证过；
> - 证书路径、令牌文件路径的写法按 Windows 习惯给出（`%USERPROFILE%`、盘符），其它平台需换成 POSIX 路径；
> - 全部 185 个测试用例的实测环境是 Windows + Node 24。
>
> 在其它平台使用前，请先跑 `node --test` 并自行验证局域网访问链路。

---

## 与 web 版的差别（只有这些）

| 项 | web 版 dsh-login-gateway | 本仓（桌面版） |
|---|---|---|
| 外部入口端口 | 3081 | **3082** |
| 反代目标 | 固定 127.0.0.1:**3080**（`dsh web`） | **运行时自动发现**宿主 `webServer` 实测端口，不写死（兜底值已失效，见「版本兼容」） |
| 用户存储 | `~/.dsh-login-gateway/` | `~/.dsh-login-gateway-desktop/` |
| 安装 profile | `web`（`dsh plugin --profile web add`） | `desktop`（应用内插件页，见下） |
| 登录墙 / 反代 / 令牌交换 / 限速 / 改密 | 完全相同 | 完全相同 |

端口分开是刻意的：桌面宿主和 `dsh web` 可能同时跑在同一台机器上，撞端口会 `EADDRINUSE`；
用户目录分开是刻意的：两个门卫各管各的账号与一次性令牌。

---

## 桌面端安装

桌面 profile 由 Electron 独占管理——`dsh plugin --profile desktop add` 会被 CLI 直接拒绝：

```
error: profile "desktop" is managed exclusively by the Electron application
```

因此装法有三种，任选其一：

**方式 A：应用内插件页（推荐）**

打开 dsh Desktop → 左侧 **插件** 页 → 安装本地目录 `D:\DSH\dsh-login-gateway-desktop`
（或本仓所在路径）。插件页走的是与应用同一套 Plugin Manager，会把包名追加进
`~/.dsh/profiles/desktop/package.json` 的 `dsh.profile.bundles`。

**方式 B：手改 profile 清单 + pnpm**

```powershell
# 1) 关掉 dsh Desktop（profile 有锁，运行中改会被 DesktopProjectManager 拒绝）
# 2) 在桌面 profile 里把本仓库装成 link
cd $env:USERPROFILE\.dsh\profiles\desktop
pnpm add "link:D:/DSH/dsh-login-gateway-desktop"
# 3) 编辑 package.json，把 @runfa.li/dsh-login-gateway-desktop 追加到 dsh.profile.bundles 末尾
# 4) 重启 dsh Desktop
```

**方式 C：让 dsh 自己装**

在 dsh Desktop 的会话里让 agent 调用插件管理工具（`tool-plugin-manager`）安装本目录。

装好后**重启 dsh Desktop** 生效。

### 从 npm 安装

本包在 npm 上的名字是 `@runfa.li/dsh-login-gateway-desktop`（scope 即 npm 账号 `runfa.li`）。
**npm 版本走本插件自己的语义化线**（`0.1.0` 起），与 git tag 对齐的宿主版本号无关（见「发布」）。
稳定版在 `latest`，预发布版（带 `-`）在 `next`：

```
# 桌面端：应用内 插件 页 → 安装 → 填包名
@runfa.li/dsh-login-gateway-desktop
```

插件页走的是与应用同一套 Plugin Manager（同「方式 A」），会把包名写进 `~/.dsh/profiles/desktop/package.json`。
`dsh plugin --profile desktop add` 依然会被 CLI 拒绝——桌面 profile 只能由应用侧写入。

---

## 快速开始（首次使用）

1. 拿一次性初始化令牌，二选一：
   - 看 dsh Desktop 的宿主日志：门卫启动时会打印一行
     `[login-gateway] 登录门卫未初始化，请访问 http://<主机>:3082/setup 并输入一次性令牌：XXXX-...`
   - 读令牌文件：`%USERPROFILE%\.dsh-login-gateway-desktop\setup-token.txt`
2. 浏览器打开 `http://<这台电脑的局域网IP>:3082/setup`，输入令牌 + 管理员用户名 + 密码（≥8 位）。
3. 初始化完成后跳转登录页，用刚建的账号登录，即可进入**这台电脑上正在运行的 dsh Desktop**。

> 令牌只在未初始化阶段有效；初始化完成后 `/setup` 返回 410，令牌文件被删除。

---

## 局域网访问

1. 确认门卫在监听：`netstat -ano | findstr 3082`（应为 `0.0.0.0:3082`）。
2. 其他电脑打开 `http://<本机局域网IP>:3082`。
3. 放行防火墙入站端口 3082（管理员 PowerShell）：
   ```powershell
   New-NetFirewallRule -DisplayName "dsh desktop gateway 3082" -Direction Inbound -Protocol TCP -LocalPort 3082 -Action Allow
   ```

多网卡机器用真实的局域网 IPv4（`ipconfig`），不要用 `127.0.0.1` 或 WSL 的虚拟网卡地址。

---

## HTTPS（自签证书）

门卫**自带 TLS**，不需要前置 nginx/caddy。默认是明文 HTTP，打开 TLS 只需三步。

### 1. 生成自签证书

一条命令即可，**无需任何第三方工具链**——用系统 `openssl`：

```powershell
New-Item -ItemType Directory -Force -Path "$env:USERPROFILE\.dsh\certs" | Out-Null
openssl req -x509 -newkey rsa:2048 -nodes -days 825 `
  -keyout "$env:USERPROFILE\.dsh\certs\gateway-key.pem" `
  -out    "$env:USERPROFILE\.dsh\certs\gateway-cert.pem" `
  -subj "/CN=dsh-desktop-gateway" `
  -addext "subjectAltName=IP:127.0.0.1,IP:<你的局域网IP>,DNS:localhost,DNS:<你的主机名>"
```

**SAN 必须按你实际的访问地址填写**（把 `<你的局域网IP>` 换成 `ipconfig` 里的真实 IPv4）。
浏览器是拿你地址栏里的地址去校验证书 SAN 的——只写 IP 就用 IP 访问，只写域名就用域名访问，
对不上就是证书错误。**换网络（换 Wi-Fi、换网段）后 IP 变了，需要重新签一张。**

证书放在 `%USERPROFILE%\.dsh\certs\` 是刻意的：在插件仓库之外，不会被误提交进版本库。

### 2. 在 profile 用户层启用

编辑 `~/.dsh/profiles/desktop/cordis.patch.yml`，追加：

```yaml
- id: login-gateway
  config:
    listenHost: '0.0.0.0'
    listenPort: 3082
    targetHost: '127.0.0.1'
    sessionTtlHours: 24
    maxLoginAttempts: 5
    lockMinutes: 5
    clientLoopbackTrust: true
    tls:
      enabled: true
      certPath: 'C:\Users\<你>\.dsh\certs\gateway-cert.pem'
      keyPath: 'C:\Users\<你>\.dsh\certs\gateway-key.pem'
```

补丁是**整段替换** `config`——上面把默认项全部写全了，漏写一项就会回退成代码默认值。

### 3. 重启 dsh Desktop

profile 配置是**加载期**读取的，改完必须重启桌面端才生效（不像 `settings.yaml` 会热更新）。

### 生效后的变化

| 项 | 之前 | 之后 |
|---|---|---|
| 入口协议 | `http://<主机>:3082` | `https://<主机>:3082` |
| 会话 Cookie | 无 Secure 标记 | 自动带 `Secure` |
| 响应头 | 无 HSTS | `Strict-Transport-Security: max-age=31536000` |

### 让浏览器信任自签证书

自签证书不在系统信任库里，浏览器首次访问会拦一次。三选一：

1. **单次放行**：点"高级" → "继续前往"（每次新会话都要点）。
2. **导入信任库（推荐）**：双击 `gateway-cert.pem` → 安装到"受信任的根证书颁发机构"。之后所有 SAN 内的地址都不再报警。
3. **让其它电脑也信任**：把 `gateway-cert.pem`（**只给证书，绝不给 `gateway-key.pem`**）拷到那台机器，同样导入受信任根存储。

> [!IMPORTANT]
> **HSTS 是一道单向门。** 开启 TLS 后门卫会给浏览器下发 `max-age=31536000`（一年）的 HSTS，
> 浏览器在这一年内对该主机**强制走 HTTPS**，即使你之后改回明文 HTTP 也会被自动跳转。
> 若确定要退回 HTTP，需在浏览器里清掉该主机的 HSTS 记录
> （Chrome/Edge：`chrome://net-internals/#hsts` → Delete domain security policies）。

> [!NOTE]
> **TLS 只加密"浏览器 → 门卫"这一跳。** 门卫到宿主是本机回环（`127.0.0.1`），本来就是明文且不出网，
> 无需加密。所以自带 TLS 与前置反代 TLS 二选一即可，不要叠加。

---

## 工作原理

```
局域网浏览器 ──HTTP/WS──▶ 0.0.0.0:3082（门卫：登录校验 + 会话 Cookie）
                              │ 通过校验后全量反代（Host/Origin 改写为 loopback 形态）
                              ▼
                    127.0.0.1:<自动发现的宿主端口>（dsh Desktop 宿主，信任围栏放行）
```

三个要点：

1. **信任围栏**：dsh 0.1.2+ 的 `/api` 会校验 `Host`，非 loopback 一律 403。门卫把
   `Host`/`Origin`/`Sec-Fetch-Site` 改写成 loopback 形态，让宿主把请求当作本机请求放行。
2. **浏览器鉴权（令牌交换）**：dsh 0.1.2+ 起首页与 `/api` 必须携带宿主签发的 `dsh-auth-*`
   Cookie，而该 Cookie 只能用启动令牌换取。启动令牌只打印在宿主终端里，远端浏览器拿不到
   ——所以门卫在「已登录用户的首页导航」上**代跑一次交换**，把 `303 + Set-Cookie` 原样透传给
   浏览器。令牌只出现在门卫→宿主这一跳，不进入任何下发给浏览器的内容。
3. **HTML 注入**：经非 loopback 的 `http://` 页面访问时浏览器处于**非安全上下文**，
   `crypto.randomUUID` 不存在，dsh 客户端会启动即崩。门卫在反代 HTML 时注入 polyfill；
   同时注入「改密 / 退出」悬浮栏，并修正 dsh 的 loopback 判定（否则设置页会退化成内存
   持久化，改了不生效且不报错）。

---

## 界面语言（中文 / 英文）

门卫**自产**的界面与文案都是中英双语：登录页、初始化页、错误提示（登录失败、锁定、密码校验……）、
以及注入到 dsh 页面里的「改密 / 退出」悬浮栏。**默认中文。**

判定优先级（高 → 低）：

1. 配置项 `locale` 钉死（`zh` / `en`）——写了就完全不随浏览器变，此时页面上**不显示**语言按钮；
2. 用户手动切换：登录页 / 初始化页右上角的语言按钮，选择写进 Cookie `dsh_gw_locale`（一年有效，未登录也可用）；
3. 浏览器 `Accept-Language`；
4. 兜底 `zh`。

切换动作是 `POST /__gateway/locale?lang=zh|en`：只写 Cookie、不碰会话，非法 `lang` 返回 400；
配置项 `locale` 已钉死时该端点返回 409（写了也不会生效，不做无声的空操作）。
dsh 自身的界面语言不归门卫管——门卫只翻译它自己产出的那部分文字。

---

## 配置项

随包挂载层（`cordis.patch.yml`）只给默认值。要改就在桌面 profile 的用户层覆盖：

```yaml
# ~/.dsh/profiles/desktop/cordis.patch.yml
- id: login-gateway
  config:
    listenHost: '0.0.0.0'
    listenPort: 3082
    targetHost: '127.0.0.1'
    # targetPort 故意不写 = 自动发现（运行时读宿主 webServer 实测端口）。
    # 0.2.1 起宿主端口是随机的（--port 0），兜底值已失效——除排障外不要显式写死。
    sessionTtlHours: 24
    maxLoginAttempts: 5
    lockMinutes: 5
    clientLoopbackTrust: true
```

注意：补丁是**整段替换** `config`，覆盖时必须把要保留的项全部写全。

| 字段 | 默认 | 说明 |
|---|---|---|
| `listenHost` | `0.0.0.0` | 门卫监听地址 |
| `listenPort` | `3082` | 门卫监听端口（3081 留给 web 版） |
| `targetHost` | `127.0.0.1` | 桌面宿主地址 |
| `targetPort` | *自动发现* | 不写 = 运行时读宿主 `webServer` 实测端口；0.2.1 起宿主端口随机（`--port 0`），写死仅用于排障 |
| `sessionTtlHours` | `24` | 登录会话有效期 |
| `maxLoginAttempts` | `5` | 单维度失败上限 |
| `lockMinutes` | `5` | 触发上限后的锁定时长 |
| `clientLoopbackTrust` | `true` | 注入 loopback 信任补丁（设置持久化必需） |
| `settingsFileDownload` | `true` | 暴露 `/__gateway/settings.yaml` 下载路由 |
| `trustProxy` | `false` | 前置反代时置 true 才信 `X-Forwarded-For` |
| `tls` | 无 | 自带 HTTPS：`{ enabled: true, certPath, keyPath }`。启用后自动开 `secureCookie`（Cookie 带 Secure）并下发 HSTS；证书读不到会**显式启动失败**（fail-fast），不会静默退回明文 |
| `locale` | *自动* | 界面语言：`zh` / `en` 钉死；不写 = 按 Cookie → `Accept-Language` → 中文 自动判定（见「界面语言（中文 / 英文）」） |

---

## 故障排查

| 现象 | 原因与处理 |
|---|---|
| 其他电脑连不上 | 防火墙没放行 3082；或门卫没起（看宿主日志里的 `外部入口已启动`） |
| 登录后页面白屏 | 宿主没在跑：确认 dsh Desktop 开着，`netstat -ano | findstr LISTENING` 里有宿主进程在听回环端口。**0.2.1 起宿主端口是随机的**（`--port 0`），别按 19387 找 |
| 登录后 `502` | 反代目标不可达。看启动日志 `外部入口已启动…反代至 …`（会标注「自动发现/兜底」），确认它指的端口确实在听；只有日志显示「兜底」时才需要处理 |
| 设置改了不生效 | `clientLoopbackTrust` 被关掉了，设置页退化成内存持久化 |
| 页面能开但交互报错 | 非安全上下文缺 `crypto.randomUUID`：确认 HTML 注入没被前置反代剥掉 |
| 开了 tls 后端口连不上 | 证书路径写错或文件不可读（启动会 fail-fast 报错）；确认是否同时起了别的服务占端口 |
| 浏览器报证书无效 | 自签证书未被信任，或 SAN 里没有你地址栏用的那个地址（IP/域名不匹配）。重签并把 SAN 写全，或把 `gateway-cert.pem` 导入受信任根存储 |
| 改回 http 却被自动跳 https | 之前收了 HSTS（一年有效）。到浏览器的 `net-internals/#hsts` 删掉该域名的安全策略 |
| 忘记密码 | 删掉 `%USERPROFILE%\.dsh-login-gateway-desktop\users.json`，重启后重新走 `/setup` |

---

## 安全说明

- 门卫只提供**登录墙 + 反代**，不改变 dsh 本身的权限模型：登录进来的用户对这台电脑拥有
  dsh Desktop 的全部能力（跑命令、改文件）。**只在你信任的网络里开**。
- 跨公网访问**必须开 TLS**（见上方「HTTPS（自签证书）」）：明文 HTTP 下密码与 Session Cookie
  以明文过网，且浏览器处于非安全上下文。
- 登录失败限速是双维度的（IP + 用户名），并有全局节流防 CPU 打满。
- 会话 Cookie 默认绑定 User-Agent，被嗅探后在别的客户端上不可复用。
- `trustProxy` 直连场景必须保持 `false`，否则攻击者可伪造 `X-Forwarded-For` 绕过限速。

---

## 版本兼容

插件在 `package.json` 中声明了 `dsh.engines.dsh` 与 `peerDependencies["@deepseek-ai/dsh"]`
（均为 `>=0.1.7-alpha.0 <0.1.8 || >=0.2.0-alpha.0 <0.3.0 || >=0.2.1-alpha.0 <0.3.0 || >=0.2.2-alpha.0 <0.3.0 || >=0.3.0-alpha.0 <0.4.0`）与 `engines.node`（`^22.19.0 || >=24.0.0`）。

> **两条版本线（2026-12-14 起解耦）**：git tag 对齐所适配的 dsh 宿主版本（`v0.3.0-rc.1` …），
> `package.json` 的 `version` 是本插件自己的语义化版本（npm 上装到的是这一条）。
> 例如 tag `v0.3.0-rc.1` 对应的 npm 版本是 `0.1.0`，两者不再逐字相等。

> **闸的读取顺序（0.2.1-rc.3 起）**：判定函数**有 `engines.dsh` 就只读它**，没有才读
> `peerDependencies` 里 `@deepseek-ai/dsh*` 的条目——两者都改是为了哪边生效都不输。
> 判定带 `includePrerelease: true`（纯比较器），而 pnpm 安装期是严格 semver——预发布版必须有**同元组**
> 预发布下界才被满足，所以 0.1.7-`rc.*`、0.2.0-`rc.*`、0.2.1-`rc.*`、0.2.2-`rc.*`、0.3.0-`rc.*` 各有自己的 clause。
> 上界 `<0.4.0` 让未来的 `0.4.0-*` 必须先验证再放行（注意纯比较器下 `<0.4.0` 会放行 `0.4.0` 的预发布）。

| dsh 桌面运行时 | 状态 |
| --- | --- |
| `0.1.5-*` / `0.1.6-*` 及更早 | ❌ 不支持（契约收窄，见下） |
| `0.1.7-alpha.0` ~ `0.1.7-rc.*` | ✅ 正常工作 |
| `0.2.0-alpha.0` ~ `0.2.0-rc.*` | ✅ 正常工作 |
| `0.2.1-alpha.0` ~ `0.2.1-rc.*` | ✅ 正常工作；真机闸放行 + 对真实宿主实测通过（见下） |
| `0.2.2-alpha.0` ~ `0.2.2-rc.*` | ✅ 正常工作；真机闸 PASS + 契约逐条复核零漂移（见下） |
| `0.3.0-alpha.0` ~ `0.3.0-rc.*` | ✅ **当前适配目标**；真机闸 PASS；令牌取法已按 0.3 的 `entry-url` 事件适配（见下） |

> 契约收窄（2026-09-27）：桌面运行时基线是 0.1.7-rc.2，旧线不再支持。保留 `>=0.1.5-` 段会让
> pnpm 把 `@deepseek-ai/dsh` 解析到 `0.1.5-rc.3` 并装进本仓 `node_modules`（实测发生过）。

### dsh 0.2.1-rc.2 适配结论（2026-10-19）

对桌面端 `D:\DeepSeek Harness`（`DeepSeek Harness.exe` `FileVersion 0.2.1-rc.2`）做了
asar 解包源码比对 + **真机闸实测 + 真实宿主端到端实测**，要点：

- **⚠️ 反代目标端口不再是固定值（本轮唯一的破坏性变更）**：0.2.0 及更早的
  `dsh-desktop-host/lib/index.js` 硬编码 `args: ["--no-open", "--port", "19387"]`；
  **0.2.1 起改为 `--port 0`**（由内核分配随机端口，本机实测 `32489`），
  `19387` 在整个 app.asar 中已**搜不到**。插件依赖的「优先读宿主 `webServer` 实测端口」
  恰好正中要害——这也是它能在 0.2.1 上照常工作的原因；但**兜底值 19387 已彻底失效**，
  任何钉死该端口的配置都会表现为「登录成功但页面全白」。
  `test/desktop-live-host.test.js` 已改为**运行时发现**宿主端口（`DSH_DESKTOP_HOST_PORT`
  → `DSH_WEB_URL` → 历史端口兜底），不再硬编码——否则该组用例会在 0.2.1 上**静默 SKIP**（实测踩过）。
- **兼容区间补 0.2.1 段**：用宿主自带的 `evaluatePluginCompatibility` 实测——**旧区间
  `… || >=0.2.0-alpha.0 <0.3.0` 在 0.2.1-rc.2 下同样 PASS**（宿主闸带 `includePrerelease`，
  `<0.3.0` 会放行 0.2.1-rc.2），所以这不是「不补就加载不了」。补的理由是 **pnpm 安装期
  的严格 semver 会拒**（`0.2.1-rc.2` 判定为 `strict=false / host=true`）——安装期与启动期分叉，
  补上后两个模式一致为 `true`。反向对照：`>=0.1.7-alpha.0 <0.1.8` 被宿主闸拒（REJECT）。
- **新增 Host/Origin 信任围栏，且「改写三头」方案依然必需且有效**：
  0.2.1 的 `dsh-client-connection` 引入 `isTrustedApiRequest()`，对每个 `/api` 请求校验
  Host（须为 loopback / bind 地址 / 显式 `trustedHosts`）与 `Origin` 同源、拒绝 `Sec-Fetch-Site: cross-site`。
  **实测**（直打宿主）：非 loopback Host → `403 forbidden`；loopback Host → `401 unauthorized`。
  门卫把 Host/Origin 改写为 loopback 形态后正常过栅栏（经门卫拿 401 而非 403）。
- **浏览器鉴权契约零漂移**：`authenticatedUrl(baseUrl)`、`COOKIE_PREFIX = "dsh-auth-"`、
  `303` 令牌交换、401 文案全部与 0.1.7/0.2.0 逐字一致（`sessionCookie` 仅新增可选 `secure` 形参，
  默认 `false` 时输出与旧版逐字相同）。
- **client bundle 无需改动**：`configForms` 服务、`remote.$host.isLoopback` / `hostFacts`
  （缓存键仍是 `home`）、`__ModuleLoader__.load({id, factory})` 形状均未变。
  `dsh-client-ui-settings` 0.2.1 移除了 `persistence` 字段（settings 不再有 memory/host 分叉），
  本插件的兜底修复按 `owner.persistence !== undefined || owner.mirror` 门控，**遇到该字段缺失时
  自动跳过**，属预期行为、非故障。

测试：`node --test`（**185 例全绿、0 跳过**，含 3 例 `desktop-live-host` 对**真实运行中的
0.2.1-rc.2 桌面宿主**实测：直连 401 基线、门卫改写 Host 后过栅栏、响应字节一致）。

### dsh 0.2.2-rc.1 适配结论（2026-11-06）

对桌面端 `D:\DeepSeek Harness`（`app.asar/dsh/package.json` 的 `version` = **0.2.2-rc.1**）做了
asar 解包源码逐条复核 + **宿主自带 `evaluatePluginCompatibility` 真闸实测**。
结论：**`src/`、`lib/client.js` 与 `cordis.patch.yml` 零改动**，改动只在声明面与守护测试。

- **判定闸坐标又漂了，但语义没变**：0.2.2-rc.1 在 `dsh-app-boot/lib/index.js:1097-1116`
  （`unmetRequirements()`）：顶层 `engines.dsh` 存在则它单独判定，否则逐条判 `@deepseek-ai/dsh*`
  的 peer；`:1094` 的 `satisfies` 仍带 `{ includePrerelease: true }`，`:1129` 的
  `evaluatePluginCompatibility` 返回 `undefined` = PASS。**每版都要重 grep，别引旧行号**。
- **补 0.2.2 段的真实理由是「装不上」，不是「加载被拒」**（实测数据）：
  旧区间 `… || >=0.2.1-alpha.0 <0.3.0` 在宿主闸下判 `0.2.2-rc.1` → **PASS**
  （`includePrerelease` 放过 `<0.3.0` 的预发布），但 **pnpm 严格模式 → `false`**。
  补段后两种模式一致为 `true`；反向对照 `0.3.0` → 宿主闸 **REJECT**（真负例）。
- **反代目标端口仍然必须自动发现**：`dsh-desktop-host/lib/index.js:449-455` 依旧写
  `args: ["--no-open", "--host", "127.0.0.1", "--port", "0"]`；`dsh-host-webserver/lib/index.js:335`
  `super(ctx, "webServer")`、`:342` 的 `port` getter 取 `server.address().port` 实测值——
  插件读 `ctx.get('webServer').port` 的路径未变。
- **Host/Origin 信任围栏语义未变**（`dsh-client-connection/lib/index.js:240-249`
  `isTrustedApiRequest`）：Host 须为 loopback / `trustedHosts` / bind 地址，拒绝
  `Sec-Fetch-Site: cross-site`，`Origin` 存在时须与 Host 同源。门卫的「改写三头」方案照旧有效。
- **浏览器鉴权契约零漂移**：`COOKIE_PREFIX = "dsh-auth-"` + `cookieName(authority)` =
  `base64url(sha256(authority))`（`:335-337`）；`requestAudience()`（`:307-316`）在
  **HTTP 监听器下仍取 `host`**（只有 `secure` 才取 `origin`），而门卫→宿主这一跳是 http，
  故按 `targetHost:targetPort` 反推 cookie 名的逻辑成立；`authenticatedUrl()`（`:440-444`）
  仍只加 `token` 查询参数，`:458-470` 仍是「`GET /` + 单个 token → 303 + 铸 cookie」。
- **client 侧形状未变**：`dsh-api-gateway/lib/client.browser.js:1661-1667` 的 `$host` 仍是
  `{ home, isLoopback }` 且缓存键仍是 `home`；`dsh-client-connection/lib/client.browser.js:1421-1424`
  的 connection handle 仍是字面量对象（`isLoopback` 可写）；`window.__ModuleLoader__` 仍在
  `dsh-client-modules` 里。`dsh.client` manifest 的 `platform: web` / `inject` / `immediately`
  三键继续被识别。
- **测试**：`node --test` **185 例全绿、0 跳过**（其中 3 例 `desktop-live-host` 打的是
  **正在运行的 0.2.2-rc.1 桌面宿主**——`DSH_WEB_URL=http://127.0.0.1:29693`，随机端口；
  直连基线 401、经门卫拿 401 而非 403、响应逐字节一致）。`test/supply-chain.test.js` 新增 0.2.2 段守护
  （engines 正则 + 判定表行 `0.2.2-alpha.0` / `0.2.2-rc.1` / `0.2.2`），并补一条
  **严格模式专用**负例 `0.3.0-alpha.0`（宿主闸模式下它会 PASS，注释已写明）。
  **变异测试**：把两串区间改回旧值 → 3 条守护当场变红，恢复后全绿。

### dsh 0.3.0-rc.1 适配结论（2026-12-14）

对桌面端 `D:\DeepSeek Harness`（`app.asar/dsh/package.json` 的 `version` = **0.3.0-rc.1**，
`@deepseek-ai/dsh` 同为 `0.3.0-rc.1`，Cordis 4.2.0）做了 asar 源码逐条复核 +
**宿主自带 `evaluatePluginCompatibility` 真闸实测**。结论：**有一处真断点**（令牌取法），
其余契约零漂移。

- **判定闸坐标**：0.3.0-rc.1 在 `dsh-app-boot/lib/index.js:7965-8024`
  （`evaluatePluginCompatibility`）：有 `engines.dsh` 就只用它，否则逐条判
  `@deepseek-ai/dsh*` peer；`satisfies`（`:7989-7990`）仍带 `{ includePrerelease: true }`。
  旧区间 `… <0.3.0` 在其下判 `0.3.0-rc.1` 靠预发布侥幸 **PASS**，但 `0.3.0` 正式版
  与 pnpm 严格模式双双 REJECT——补 `>=0.3.0-alpha.0 <0.4.0` 段消除分叉。
- **⚠️ 唯一真断点：启动令牌取不到（`connection.authenticatedUrl` 已删除）**。
  0.3.0 的 `HostConnectionService`（`dsh-client-connection/lib/index.js:359` 起）
  已无 `authenticatedUrl` 方法；令牌改由 `dsh-host-authentication-token`
  在 `webserver/entry-url` 事件里塞进 entries（`:1251-1257`，`authenticatedUrl` 现在是
  该包内部 `BrowserAuth` 的方法）。门卫旧路恒返回 null → 首页导航永不交换 →
  远端浏览器恒 401。本仓已适配：`resolveDshAuth` 先经
  `ctx.emit(webServer, 'webserver/entry-url', baseUrl, entries)` 收集 entries，
  按官方 `tokenLoginUrl` 的同源过滤（origin + pathname 一致、token 恰一条）摘出令牌；
  旧路 `connection.authenticatedUrl` 保留兜底——按能力分叉，不按版本号分叉。
- **端口自动发现不变**：`dsh-host-webserver` 仍 `super(ctx, "webServer")`，
  `port` getter（`:346-348`）仍返回 `listenedPort`。
- **围栏与 cookie 名不变**：`requestAudience` 在 HTTP 监听器下仍取 `host`
  （`dsh-host-authentication-token/lib/index.js:76-85`），`cookieName(authority)` 仍是
  `dsh-auth-` + base64url(sha256)（`:104-105`），303 交换仍在（`:287-314`、`:332-335` 分支）；
  门卫的「改写三头 + 按 targetPort 反推 cookie 名」照旧成立。
- **client 侧形状未变**：浏览器端 connection handle 仍是字面量对象（`isLoopback` 可写，
  由页面 hostname 决定）；`configForms` 服务仍在（`dsh-client-ui-settings`）。
  `settingsScope` 已不存在，本插件的双名尝试自动跳过，属预期。
- **测试**：`node --test` **174 例全绿、0 跳过**（新增 `test/token-exchange.test.js` 的
  0.3 新路用例：connection 无 `authenticatedUrl`、只经事件给令牌时交换仍成功且令牌不下发）；
  `test/supply-chain.test.js` 新增 0.3.0 段守护 + 判定表行，严格模式负例改为 `0.4.0-alpha.0`。
  **变异测试**：区间改回旧值 → 守护变红（见提交记录）。
  活体验收（重启桌面端后经门卫登录打开页面）需重启本机桌面宿主，属交付后验收项，见下。

## 开发

```sh
node --test          # 全部测试（零依赖，node 内置 test runner）
```

`docs/` 是内部适配与审计记录，不随包发布（见 `.gitignore`）。

## 发布（维护者）

**版本号就是发布开关。** 两条版本线各管一段，别再写成同一个号：

- **git tag** = 所适配的 dsh 宿主版本（`v0.3.0-rc.1` …），只用于对齐官方发布里程碑；
- **`package.json` 的 `version`** = 本插件自己的语义化版本（`0.1.0` 起独立演进），npm 上装到的是这一条。

发版流程：改 `package.json` 的 `version`、同步 `CHANGELOG.md`、提交并 push 到 `master`；GitHub Actions
（`.github/workflows/publish.yml`）会先用 registry 状态码判断这个版本是否已存在，不存在才 `npm publish`——
重复发布是硬 409，所以不做「失败即重试」。

| 版本形态 | dist-tag | 装法 |
|---|---|---|
| `0.1.0`（稳定） | `latest` | `@runfa.li/dsh-login-gateway-desktop` |
| `0.1.1-rc.1`（含 `-`，预发布） | `next` | `@runfa.li/dsh-login-gateway-desktop@next` |

首次发布或本地手工发布：

```sh
npm login                      # 需要一个对该包有 publish 权限的账号
npm test                       # 本仓没有也不允许安装/发布钩子（supply-chain 测试守着），这一步必须自己跑
npm pack --dry-run             # 先看清单：files 白名单，14 个文件左右
npm publish --dry-run          # 演练：只校验，不写 registry
npm publish                    # 稳定版（0.1.x）：默认打 latest
npm publish --tag next         # 预发布版本务必带标签，别把 rc 顶成 latest
```

CI 侧需要仓库 Secret `NPM_TOKEN`（npm granular access token，权限只给这一个包 + publish；
账号开了 2FA 时必须是 bypass-2FA 的 granular token，否则 CI 会卡在一次性验证码上）。
装好后在 dsh Desktop 的插件页按包名安装，重启宿主生效。

## License

MIT
