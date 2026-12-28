window.__ModuleLoader__.load({
	id: "@runfa.li/dsh-login-gateway-desktop",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		/**
		 * Client projection of dsh-login-gateway-desktop（桌面端分支）。
		 *
		 * 桌面端与 web 端的差别只在宿主形态：dsh Desktop 的页面由 Electron 壳
		 * 从 dsh://app/ 直供，不经过 webServer，因此门卫的「反代 HTML 注入」在
		 * 桌面页面上不存在。桌面壳的 transport 不含 ownsHost（dsh-desktop-host
		 * 只上报 streamBaseUrl），所以桌面页判非 loopback 时同样需要这里修正。
		 *
		 * 经门卫反代（外部域名/IP）访问 dsh 时，服务端会把 Host/Origin 改回
		 * 127.0.0.1 以通过信任围栏，但浏览器端 `location.hostname` 仍是外部域名，
		 * 导致 dsh 把会话判为非 loopback，客户端因此按远程会话行事（设置界面与
		 * 「打开配置文件」等仅本机可用的入口被降级或隐藏）。这里在浏览器端把
		 * loopback 判定修正为 true，使这些能力恢复。
		 *
		 * dsh 0.4 契约复核（逐包源码比对）：
		 * - `dsh-client-connection` 客户端的 `handle.isLoopback` 仍是可写属性
		 *   （由 transport.ownsHost 或页面 hostname 决定），直接置 true 生效。
		 * - `dsh-api-gateway` 的 ClientRemoteService 以 `hostFacts` 按 home 缓存
		 *   `{home, isLoopback: connection.isLoopback}`，旧缓存值需就地修正。
		 * - 0.4 的 ConfigForms 已无 persistence/mirror 字段，旧的 settingsScope /
		 *   configForms 持久化兜底不再需要，已移除。
		 */

		/** Required Client services: the dsh Connection carrier provided by dsh-client-connection. */
		const inject = ["connection"];

		/**
		 * Browser-side entry. 同步执行（Cordis 要求 apply 不 async）。
		 * 全程 try/catch，绝不让本插件内部异常影响 dsh boot。
		 */
		function apply(ctx) {
			try {
				// 1) 先置 isLoopback —— 若 ui-settings 尚未 activate，其构造时读到 true 自会走 host。
				const conn = typeof ctx.get === "function" ? ctx.get("connection", false) : ctx.connection;
				if (conn && !conn.isLoopback) {
					conn.isLoopback = true;
				}

				// 1b) `remote.$host` 的 hostFacts 缓存修正（0.4 仍会缓存）。
				//     `$host` getter：home 未变就复用旧 hostFacts；旧值可能是在我们修正
				//     conn.isLoopback 之前取的（isLoopback:false）。就地改缓存值即可：
				//     下一次 getter 调用 home 未变 → 直接返回我们改过的对象。
				const remote = ctx.get && ctx.get("remote", false);
				const facts = remote && remote.hostFacts;
				if (facts && facts.isLoopback === false) {
					facts.isLoopback = true;
				}

				// 2) settings-general 的「打开配置文件」入口同样以
				//    `remote.$host.isLoopback` 门控：非 loopback 时该入口整块不渲染。
				//    上面 1/1b 已按同一时序修正，此处不再重复动作。
			} catch (error) {
				// 静默失败：不阻断 dsh boot
			}
		}

		exports.apply = apply;
		exports.inject = inject;

		return module.exports;
	}
});
