[English](README.md) | [简体中文](README.zh-CN.md)

# dsh-login-gateway-desktop

Login-gateway plugin for the DeepSeek Harness **desktop client (Electron)**.

The dsh Desktop host process (launched by `dsh-desktop-host`) listens on the loopback address only,
so other computers on the LAN cannot reach it. This plugin opens a second entry point on the outside
(default `0.0.0.0:3082`): visitors first pass a **username/password login**, and after a successful
login the gateway **reverse-proxies everything** (HTTP + WebSocket) to the desktop host. The desktop
host itself keeps listening on loopback only.

The reverse-proxy target port is **discovered at runtime** (by reading the host `webServer`'s actual
listening port); no value is hardcoded. Desktop hosts from 0.1.x/0.2.0 used to listen on a fixed
`127.0.0.1:19387`, but **since 0.2.1 `dsh-desktop-host` uses `--port 0`** (a random port; `32489` was
observed on this machine) — pinning the port would make the plugin silently proxy to the wrong target
after the host changes port, showing up as "login succeeds but the page is blank".

Zero runtime dependencies (Node.js built-in modules only), Node 22+ ESM.

> This project is the **desktop** fork of [dsh-login-gateway](https://github.com/runfali/dsh-login-gateway):
> the same login-wall / reverse-proxy / token-exchange core, with the default deployment surface
> retargeted at the desktop host. Both repositories can run at the same time on two profiles of the
> same machine — ports and data directories are already separated.

> [!WARNING]
> **Platform support: verified on Windows only.** Linux and macOS are unverified; do not use them in
> production as-is.
>
> Specifically uncovered:
> - the firewall rule uses a Windows-only command (`New-NetFirewallRule`); on Linux/macOS you must
>   configure an equivalent rule yourself;
> - the `nativeOpenAvailable()` "open in app" branch is verified on Windows only;
> - certificate and token file paths are written in Windows style (`%USERPROFILE%`, drive letters);
>   other platforms need POSIX paths;
> - all 172 test cases ran on Windows + Node 24 (the three live-host cases need `DSH_DESKTOP_HOST_PORT`; without it they are reported as skipped).
>
> Before using it on another platform, run `node --test` yourself and verify the LAN access path.

---

## Differences from the web version (only these)

| Item | Web version dsh-login-gateway | This repo (desktop) |
|---|---|---|
| External entry port | 3081 | **3082** |
| Proxy target | fixed 127.0.0.1:**3080** (`dsh web`) | **runtime-discovered** host `webServer` port, nothing hardcoded (the fallback value is stale; see "Version compatibility") |
| User store | `~/.dsh-login-gateway/` | `~/.dsh-login-gateway-desktop/` |
| Install profile | `web` (`dsh plugin --profile web add`) | `desktop` (in-app plugin page; see below) |
| Login wall / reverse proxy / token exchange / rate limiting / password change | identical | identical |

Ports are separated on purpose: the desktop host and `dsh web` may run on the same machine at the same
time, and a collision would raise `EADDRINUSE`; user directories are separated on purpose so the two
gateways each manage their own accounts and one-time tokens.

---

## Desktop installation

The desktop profile is managed exclusively by Electron — `dsh plugin --profile desktop add` is rejected
by the CLI outright:

```
error: profile "desktop" is managed exclusively by the Electron application
```

So there are three ways to install; pick any one:

**Option A: in-app plugin page (recommended)**

Open dsh Desktop → the **Plugins** page on the left → install the local directory containing this repo.
The plugin page uses the same Plugin Manager as the app and appends the package name to
`dsh.profile.bundles` in `~/.dsh/profiles/desktop/package.json`.

**Option B: edit the profile manifest by hand + pnpm**

```powershell
# 1) Quit dsh Desktop (the profile is locked; editing while it runs is rejected by DesktopProjectManager)
# 2) Install this repo as a link in the desktop profile
cd $env:USERPROFILE\.dsh\profiles\desktop
pnpm add "link:D:/DSH/dsh-login-gateway-desktop"
# 3) Edit package.json and append @runfa.li/dsh-login-gateway-desktop to the end of dsh.profile.bundles
# 4) Restart dsh Desktop
```

**Option C: let dsh install it**

In a dsh Desktop session, ask the agent to call the plugin-manager tool (`tool-plugin-manager`) to install
this directory.

After installing, **restart dsh Desktop** for it to take effect.

### Install from npm

This package is published on npm as `@runfa.li/dsh-login-gateway-desktop` (the scope is the npm account
`runfa.li`). **The npm version follows this plugin's own semver line** (from `0.1.0`), unrelated to the
host-aligned git tag (see "Publishing"). Stable releases sit on `latest`; prereleases (containing `-`)
sit on `next`:

```
# Desktop: in-app Plugins page → Install → enter the package name
@runfa.li/dsh-login-gateway-desktop
```

The plugin page uses the same Plugin Manager as the app (same as Option A) and writes the package name into
`~/.dsh/profiles/desktop/package.json`. `dsh plugin --profile desktop add` is still rejected by the CLI —
the desktop profile can only be written by the app side.

---

## Quick start (first use)

1. Get the one-time setup token, either way:
   - from the dsh Desktop host log: the gateway prints a line like
     `[login-gateway] gateway not initialized, visit http://<host>:3082/setup and enter the one-time token: XXXX-...`
     at startup when uninitialized;
   - or read the token file: `%USERPROFILE%\.dsh-login-gateway-desktop\setup-token.txt`
2. Open `http://<this machine's LAN IP>:3082/setup` in a browser and enter the token + admin username +
   password (8+ characters).
3. After setup completes you are redirected to the login page; sign in with the account you just created
   to enter **the dsh Desktop running on this machine**.

> The token is valid only while uninitialized; once setup is done `/setup` returns 410 and the token
> file is deleted.

---

## LAN access

1. Confirm the gateway is listening: `netstat -ano | findstr 3082` (should show `0.0.0.0:3082`).
2. On another computer open `http://<this machine's LAN IP>:3082`.
3. Allow inbound port 3082 through the firewall (admin PowerShell):
   ```powershell
   New-NetFirewallRule -DisplayName "dsh desktop gateway 3082" -Direction Inbound -Protocol TCP -LocalPort 3082 -Action Allow
   ```

On multi-NIC machines use the real LAN IPv4 (`ipconfig`); do not use `127.0.0.1` or a WSL virtual NIC address.

---

## HTTPS (self-signed certificate)

The gateway **ships its own TLS** — no fronting nginx/caddy needed. It defaults to plain HTTP; enabling
TLS takes three steps.

### 1. Generate a self-signed certificate

One command, **no third-party toolchain** — just the system `openssl`:

```powershell
New-Item -ItemType Directory -Force -Path "$env:USERPROFILE\.dsh\certs" | Out-Null
openssl req -x509 -newkey rsa:2048 -nodes -days 825 `
  -keyout "$env:USERPROFILE\.dsh\certs\gateway-key.pem" `
  -out    "$env:USERPROFILE\.dsh\certs\gateway-cert.pem" `
  -subj "/CN=dsh-desktop-gateway" `
  -addext "subjectAltName=IP:127.0.0.1,IP:<your LAN IP>,DNS:localhost,DNS:<your hostname>"
```

**The SAN must match the address you actually browse to** (replace `<your LAN IP>` with the real IPv4 from
`ipconfig`). The browser checks the certificate SAN against the address in the address bar — IP-only
certificates must be browsed to by IP, domain-only ones by domain; a mismatch is a certificate error.
**After switching networks (different Wi-Fi / subnet) the IP changes and you must re-issue the certificate.**

Certificates live in `%USERPROFILE%\.dsh\certs\` on purpose: outside the plugin repo, so they cannot be
committed by accident.

### 2. Enable it in the profile user layer

Edit `~/.dsh/profiles/desktop/cordis.patch.yml` and append:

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
      certPath: 'C:\Users\<you>\.dsh\certs\gateway-cert.pem'
      keyPath: 'C:\Users\<you>\.dsh\certs\gateway-key.pem'
```

A patch **replaces the whole `config` block** — the example above writes every default out in full; omitting
an item falls back to the code default for that item.

### 3. Restart dsh Desktop

Profile config is read at **load time**; editing it requires a desktop restart to take effect (unlike
`settings.yaml`, which hot-reloads).

### What changes once it takes effect

| Item | Before | After |
|---|---|---|
| Entry protocol | `http://<host>:3082` | `https://<host>:3082` |
| Session cookie | no `Secure` flag | gets `Secure` automatically |
| Response headers | no HSTS | `Strict-Transport-Security: max-age=31536000` |

### Making the browser trust the self-signed certificate

A self-signed certificate is not in the system trust store, so the browser blocks the first visit. Pick one:

1. **One-off bypass**: click "Advanced" → "Continue" (needed once per new session).
2. **Import into the trust store (recommended)**: double-click `gateway-cert.pem` → install into "Trusted
   Root Certification Authorities". Afterwards every address covered by the SAN stops warning.
3. **Make other computers trust it too**: copy `gateway-cert.pem` (**the certificate only — never
   `gateway-key.pem`**) to that machine and import it into its trusted root store the same way.

> [!IMPORTANT]
> **HSTS is a one-way door.** With TLS on, the gateway sends browsers an HSTS policy of
> `max-age=31536000` (one year): for that whole year the browser **forces HTTPS** for this host, even if
> you later switch back to plain HTTP you will be auto-redirected.
> To go back to HTTP for real, delete the host's HSTS record in the browser
> (Chrome/Edge: `chrome://net-internals/#hsts` → Delete domain security policies).

> [!NOTE]
> **TLS encrypts only the "browser → gateway" hop.** Gateway-to-host traffic is local loopback
> (`127.0.0.1`), already plaintext and never leaving the machine, so it needs no encryption. Built-in TLS
> and a fronting reverse-proxy TLS are alternatives — do not stack them.

---

## How it works

```
LAN browser ──HTTP/WS──▶ 0.0.0.0:3082 (gateway: login check + session cookie)
                               │ after login, fully reverse-proxied (Host/Origin rewritten to loopback form)
                               ▼
                     127.0.0.1:<auto-discovered host port> (dsh Desktop host, trust fence lets it through)
```

Three key points:

1. **Trust fence**: since dsh 0.1.2, `/api` validates the `Host` header and returns 403 for anything
   non-loopback. The gateway rewrites `Host`/`Origin`/`Sec-Fetch-Site` into loopback form so the host
   treats the request as a local one and lets it through.
2. **Browser auth (token exchange)**: since dsh 0.1.2 the home page and `/api` require a host-issued
   `dsh-auth-*` cookie, and that cookie can only be minted with the launch token. The launch token is
   printed only in the host terminal, so a remote browser can never have it — the gateway therefore
   **performs the exchange once on behalf of the signed-in user's home-page navigation**, passing the
   `303 + Set-Cookie` response straight through to the browser. The token appears only on the
   gateway→host hop and never in anything sent to the browser.
3. **HTML injection**: over non-loopback `http://` the browser is in a **non-secure context**, where
   `crypto.randomUUID` does not exist and the dsh client crashes on startup. The gateway injects a polyfill
   while proxying HTML; it also injects the "change password / sign out" floating bar and fixes dsh's
   loopback detection so the client treats a gateway session as a local one.

---

## UI language (Chinese / English)

Everything the gateway **produces itself** is bilingual: the login page, the setup page, error messages
(sign-in failure, lockout, password rules, …), and the "change password / sign out" floating bar injected
into dsh pages. **Chinese is the default.**

Resolution priority (high → low):

1. the `locale` config item pins it (`zh` / `en`) — once written it never follows the browser, and the
   language button is **not shown** on the page;
2. manual switching: the language button at the top-right of the login/setup pages; the choice is stored in
   the `dsh_gw_locale` cookie (one-year lifetime, usable before sign-in);
3. the browser's `Accept-Language`; 
4. fallback `zh`.

Switching is `POST /__gateway/locale?lang=zh|en`: it only writes the cookie and never touches the session;
an invalid `lang` returns 400; when `locale` is pinned that endpoint returns 409 (writing would have no
effect, so no silent no-op). dsh's own UI language is not the gateway's business — the gateway translates
only the text it produces itself.

---

## Configuration

The bundled mount layer (`cordis.patch.yml`) provides only defaults. To change something, override it in the
desktop profile's user layer:

```yaml
# ~/.dsh/profiles/desktop/cordis.patch.yml
- id: login-gateway
  config:
    listenHost: '0.0.0.0'
    listenPort: 3082
    targetHost: '127.0.0.1'
    # targetPort intentionally omitted = auto-discovery (reads the host webServer's actual port at
    # runtime). Since 0.2.1 the host port is random (--port 0) and the fallback value is stale —
    # do not pin it explicitly outside of troubleshooting.
    sessionTtlHours: 24
    maxLoginAttempts: 5
    lockMinutes: 5
    clientLoopbackTrust: true
```

Note: a patch **replaces the whole `config` block** — write every item you want to keep when overriding.

| Field | Default | Description |
|---|---|---|
| `listenHost` | `0.0.0.0` | Gateway listen address |
| `listenPort` | `3082` | Gateway listen port (3081 left for the web version) |
| `targetHost` | `127.0.0.1` | Desktop host address |
| `targetPort` | *auto-discovery* | Omitted = read the host `webServer`'s actual port at runtime; since 0.2.1 the host port is random (`--port 0`), pin it only for troubleshooting |
| `sessionTtlHours` | `24` | Login session lifetime |
| `maxLoginAttempts` | `5` | Per-dimension failure cap |
| `lockMinutes` | `5` | Lockout duration once the cap is hit |
| `clientLoopbackTrust` | `true` | Inject the loopback-trust patch (makes the dsh client treat a gateway session as loopback) |
| `settingsFileDownload` | `true` | Expose the `/__gateway/settings.yaml` download route |
| `trustProxy` | `false` | Set to `true` only behind a fronting reverse proxy that you trust `X-Forwarded-For` from |
| `tls` | none | Built-in HTTPS: `{ enabled: true, certPath, keyPath }`. Enabling it auto-enables `secureCookie` (cookies get `Secure`) and sends HSTS; an unreadable certificate **fails startup loudly** (fail-fast) instead of silently falling back to plaintext |
| `locale` | *auto* | UI language: pin `zh` / `en`; omitted = cookie → `Accept-Language` → Chinese (see "UI language") |

---

## Troubleshooting

| Symptom | Cause & fix |
|---|---|
| Other computers cannot connect | Firewall does not allow 3082; or the gateway is not up (look for `external entry started` in the host log) |
| Blank page after login | Host is not running: make sure dsh Desktop is open and a host process is listening on a loopback port (`netstat -ano \| findstr LISTENING`). **Since 0.2.1 the host port is random** (`--port 0`) — do not look for 19387 |
| `502` after login | Reverse-proxy target unreachable. Check the startup log (`external entry started… proxying to …`, which labels "auto-discovery/fallback"); confirm that port really is listening; only act if the log says "fallback" |
| Settings page behaves like a remote connection | `clientLoopbackTrust` was turned off; the loopback patch was not injected |
| Page loads but interactions error | Missing `crypto.randomUUID` in a non-secure context: check that the fronting proxy did not strip the HTML injection |
| Port unreachable after enabling TLS | Wrong certificate path or unreadable file (startup fails fast with an error); also check whether another service took the port |
| Browser rejects the certificate | Self-signed cert not trusted, or the SAN does not cover the address in the address bar (IP/domain mismatch). Re-issue with a complete SAN, or import `gateway-cert.pem` into the trusted root store |
| Switching back to HTTP still auto-upgrades to HTTPS | A previous HSTS policy (one-year lifetime) is still in the browser. Delete that domain's security policy at `net-internals/#hsts` |
| Forgot the password | Delete `%USERPROFILE%\.dsh-login-gateway-desktop\users.json` and redo `/setup` after a restart |

---

## Security notes

- The gateway provides only a **login wall + reverse proxy**; it does not change dsh's own permission model:
  a signed-in user has **all of** dsh Desktop's capabilities on this machine (run commands, edit files).
  **Only enable it on networks you trust.**
- Cross-internet access **must use TLS** (see "HTTPS (self-signed certificate)"): over plaintext HTTP the
  password and session cookie travel in cleartext and the browser sits in a non-secure context.
- Login-failure rate limiting is two-dimensional (IP + username), plus a global throttle against CPU exhaustion.
- The session cookie is bound to the User-Agent by default, so a sniffed cookie cannot be replayed from
  another client.
- Keep `trustProxy` at `false` for direct connections, otherwise an attacker can spoof `X-Forwarded-For`
  to bypass rate limiting.

---

## Version compatibility

The plugin declares top-level `engines.dsh` (the field dsh 0.4's `evaluatePluginCompatibility`
actually reads) and `peerDependencies["@deepseek-ai/dsh"]` in `package.json`
(both `>=0.4.0-alpha.0 <0.5.0-0`) and `engines.node` (`^22.19.0 || >=24.0.0`).

> **Two version lines (decoupled on 2026-12-14)**: the git tag aligns with the adapted dsh host version
> (`v0.4.0-rc.1` …), while `package.json`'s `version` is this plugin's own semver (what npm installs).
> npm `0.1.2` is the release adapted to dsh 0.4.

> **Scope narrowing (2026-12-27)**: this release targets dsh **0.4.x only**; older host lines
> (0.1.x / 0.2.x / 0.3.x) are no longer supported. The declared range is
> `>=0.4.0-alpha.0 <0.5.0-0`. The `>=0.4.0-alpha.0` lower bound is a **same-tuple** prerelease
> bound, so pnpm's strict install-time semver accepts `0.4.0` prereleases and `0.4.x` stable releases
> (e.g. `0.4.0-rc.1`), while rejecting prereleases of other tuples such as `0.4.1-rc.1`. The host gate
> uses `includePrerelease: true` and therefore also admits those `0.4.x` prereleases. The upper bound
> `<0.5.0-0` is the smallest possible `0.5.0` prerelease; it rejects every `0.5.0` prerelease and
> `0.5.0+` under **both** pnpm's strict check and the host gate. Both fields stay byte-identical: the
> host gate reads `engines.dsh` when present and otherwise falls back to the `@deepseek-ai/dsh*` peer entries.

| dsh desktop runtime | Status |
| --- | --- |
| `0.4.0` prereleases and `0.4.x` stable | ✅ **current adaptation target** (verified against `0.4.0-rc.1`) |
| `0.4.x` prereleases other than `0.4.0-*` | ⚠️ admitted by the host gate (`includePrerelease`) but rejected by pnpm strict install |
| `0.5.0` prereleases, `0.5.0` and later | ❌ unsupported (rejected by both checks) |
| `0.3.x` and earlier | ❌ unsupported (declaration narrowed; see CHANGELOG) |

### dsh 0.4.0-rc.1 adaptation notes (2026-12-27)

Source-level comparison inside `D:\DeepSeek Harness` (`app.asar/dsh/package.json` `version` = **0.4.0-rc.1**,
`@deepseek-ai/dsh` 0.4.0-rc.1, Cordis 4.3.0). Summary:

- **Launch token still comes from `webserver/entry-url`**: `dsh-web-app` still mounts
  `dsh-host-authentication-token` unconditionally (its `cordis.patch.yml` inserts it) and still emits
  `webserver/entry-url`; the 0.3 token path in `resolveDshAuth` applies unchanged. The legacy
  `connection.authenticatedUrl` fallback was removed — the plugin now trusts only the event.
- **Desktop extra authentication**: the desktop host additionally registers `DesktopAuthentication`
  (cookie `dsh-desktop-session`, exchanged for an owner peer); it is independent of the launch-token
  provider, so the gateway's token exchange is unaffected.
- **Client bundle**: 0.4's `$host` getter still caches `{ home, isLoopback }` in `dsh-api-gateway`,
  and the browser connection handle's `isLoopback` is still writable — the existing corrections for
  `connection.isLoopback` and `remote.hostFacts.isLoopback` remain effective. `settingsScope` no longer
  exists and `configForms` no longer carries `persistence`/`mirror`; the old persistence-repair fallback
  was deleted.
- **Tests**: `node --test` **172 cases, all green, 0 failed** (3 live-host cases skip unless `DSH_DESKTOP_HOST_PORT` is set; legacy 0.1.5/0.1.7-specific suites were
  removed; every test now drives token acquisition through a `webserver/entry-url` listener fake, and the
  supply-chain guard models both pnpm's strict check and the host's `includePrerelease` gate).
- **Live acceptance**: end-to-end verified against an isolated 0.4.0-rc.1 `web` host running this
  working tree (temporary `DSH_HOME` profile): gateway `/setup` → `/login` → `GET /` returned
  `303 + Set-Cookie: dsh-auth-*` from the real token provider → `GET /` with both cookies returned
  `200` HTML containing the injected polyfill, logout bar and loopback patch with our client module in
  `__DSH_BOOT__` → an `/api` probe moved from `401` to `404` (authentication passed) and
  `/index.html` returned `200`. The running desktop was **not** restarted and still loads the previous
  0.1.1 plugin (pre-restart baseline: its gateway serves the login page over HTTPS on port 3082), so loading
  0.1.2 into the real desktop remains a manual restart check.

## Development

```sh
node --test          # all tests (zero dependencies, Node's built-in test runner)
```

`docs/` holds internal adaptation and audit notes and is not published with the package (see `.gitignore`).

## Publishing (maintainers)

**The version number is the release switch.** The two version lines each govern their own half — never write
them as one number again:

- **git tag** = the adapted dsh host version (`v0.3.0-rc.1` …), used only to align with official release
  milestones;
- **`package.json`'s `version`** = this plugin's own semver (evolving independently since `0.1.0`); what npm
  installs is this line.

Release flow: bump `package.json`'s `version`, sync `CHANGELOG.md`, commit and push to `master`; GitHub Actions
(`.github/workflows/publish.yml`) first checks with a registry status code whether the version already exists
and only then `npm publish`es — a duplicate publish is a hard 409, so there is no "retry on failure" behaviour.

| Version form | dist-tag | Install |
|---|---|---|
| `0.1.0` (stable) | `latest` | `@runfa.li/dsh-login-gateway-desktop` |
| `0.1.1-rc.1` (contains `-`, prerelease) | `next` | `@runfa.li/dsh-login-gateway-desktop@next` |

First-time or manual local publishing:

```sh
npm login                      # needs an account with publish rights to this package
npm test                       # this repo has no install/publish hooks and forbids them (supply-chain tests guard this); run it yourself
npm pack --dry-run             # inspect the file list first: the files whitelist, about 14 files
npm publish --dry-run          # rehearsal: validation only, no registry writes
npm publish                    # stable (0.1.x): defaults to latest
npm publish --tag next         # prereleases must carry the tag; never let an rc take latest
```

CI needs the repo Secret `NPM_TOKEN` (an npm granular access token scoped to this one package + publish;
if the account has 2FA enabled it must be a bypass-2FA granular token, otherwise CI stalls on a one-time code).
After installing, install by package name on the dsh Desktop plugin page and restart the host to take effect.

## License

MIT
