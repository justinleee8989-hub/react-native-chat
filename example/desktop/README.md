# XIM 桌面壳（macOS、Windows）

状态（2026-12-28）：当前打包使用 Electron 45.8.2（`desktop-updates/package.mjs` 的 `electronVersion`，Mac 和 Windows 共用）。2026-11-27 曾在 Electron 37.2.6 上完成 140 项 OPFS 恢复、Keychain 跨进程恢复和受限媒体协议播放验证；换到 45.8.2 后完整应用构建及签名升级验收继续。没有修改现有DMG。

`main.cjs`是Electron入口，`shell.cjs`负责窗口生命周期、权限和重开应用，启动时用 `app-metadata.cjs` 读一次暂存时写进 `package.json` 的信息（`ximConnect`、`ximChat`、`ximVault`），交给协议和密钥保管进程；`protocol.cjs`只读取随包Web资源。密钥IPC不在 shell 里：`e2ee/vault-host.cjs`（主进程）启动并转发给密钥保管进程 `e2ee/vault-process.mjs`（不依赖 Electron 的部分在 `e2ee/vault-service.cjs`）。`e2ee/`还有设备密钥模块与preload。该入口支持macOS（Keychain）和Windows x64（DPAPI，见下文），平台列表只写在 `platforms.cjs`；其他平台必须另行实现安全存储后再开放。

## 暂存与打包

前端导出和桌面打包遵守本机串行构建规则；启动前确认其他Metro、前端构建和相关进程已结束。每次执行前检查当前进程和其他会话；旧8081保留要求已由用户开放验证窗口取代，仍不擅自结束其他任务。

在example目录执行，三个参数必须显式传入；还必须设好 `EXPO_PUBLIC_OPENIM_CHAT_URL`、`EXPO_PUBLIC_OPENIM_API_URL`、`EXPO_PUBLIC_OPENIM_WS_URL`（与导出 Web 时相同；名字和本地默认值见 `desktop/server-defaults.json`），没设就报 `XIM_SERVERS_UNSET`、拒绝暂存。本地开发加 `--dev`（或 `XIM_DESKTOP_DEV=1`）才用 127.0.0.1 默认值：

```sh
node desktop/stage.cjs [--dev] /absolute/path/to/completed-web-export /absolute/path/to/new-app-resources 1.0.0-beta.5
```

版本只是调用示例，发布时按实际版本填写。输入必须是同一份源码完成的Web导出，包含index.html；输出父目录必须存在，输出本身必须不存在。脚本拒绝递归复制到输入内部、符号链接和特殊文件；仅复制维护的shell/preload/密钥保管源码与Web导出，生成package.json。不复制测试、依赖、签名或凭证，不覆盖已有应用。之后由现有macOS签名/公证流程使用该资源目录；本脚本不签名、不上传。

依赖锁定（导出 Web 之前）：只用 `npm ci` 安装，不用 `npm install`。安装后 `git status --porcelain -- package-lock.json` 必须为空；锁文件有改动或新增了依赖时，先人工看一遍新增和升级的包（名字、来源、install 脚本），确认之后再导出。页面里的任何一个依赖都能在页面里执行代码，而保管进程的确认对话框只挡得住敏感操作，挡不住它读页面上的消息。

先前产物使用Electron37.2.6，现在打包用 45.8.2：`package.mjs` 检查 Mac 模板 Info.plist 的 `CFBundleVersion` 必须等于 `electronVersion`，`package-win.mjs` 用同一个常量。`e2ee/keyring.cjs` 优先用 safeStorage 的异步接口，运行时没有异步接口时退回同步接口，两者读写同一种信封。该目录没有安装或升级Electron；发布前要单独核对受支持运行时、API兼容性和稳定的签名/Bundle ID/userData目录，确保升级可读取旧Keychain包装密钥。禁止通过换目录或生成新钥掩盖旧数据库打不开。

## Windows（2026-12-24 起）

- 设备密钥：safeStorage 在 Windows 上用 `%APPDATA%\XIM\Local State` 里由 DPAPI 保护的密钥包装设备密钥，只有同一 Windows 用户能读。`productName` 必须保持 XIM（决定这个目录）；安装包卸载时不删这个目录。`Local State` 被删或损坏、管理员重置 Windows 密码时旧密钥读不出，照旧报错，不换目录、不生成新钥。Windows 不能对目录 fsync，`keyring.cjs` 在 Windows 上跳过这一步。
- 单实例：第二次启动交给已运行的进程，把窗口调到前面。
- 通知：`app.setAppUserModelId('com.forgelab.xim.desktop')`，与安装包的开始菜单快捷方式一致，否则 Win10/11 不显示通知。
- 菜单栏自动隐藏（按 Alt 出现）；关闭窗口即退出。
- 打开收到的文件：与 Mac 相同，只有文档和媒体用默认程序打开，其他类型（exe、bat、msi、ps1、lnk、url、iso 等，以及可能带宏的旧版 .doc/.xls/.ppt）在资源管理器中显示（`e2ee/open-policy.cjs`）；写出的文件都带 Zone.Identifier（来自网络），用户自己双击时 SmartScreen / Office 受保护的视图照常检查；文件名避开 CON、NUL 等设备名和结尾的点、空格。
- 防篡改（与 Mac 相同，2026-12-26 起）：Electron 45.8.2；资源打进 `resources\app.asar`，头部哈希写进 XIM.exe 的 `INTEGRITY/ELECTRONASAR` 资源；打安装包前翻转 fuses（关闭 RunAsNode、NODE_OPTIONS、--inspect，只加载校验过的 app.asar）；带 `--remote-debugging-port` 等调试参数启动时直接退出（`debug-switches.cjs`）。
- 打包：`desktop-updates/package-win.mjs`，见 [APP_UPDATES.md](../../docs/openim/APP_UPDATES.md) 第 10 节。

## 运行边界

- 仍使用app://xim和XIM-Desktop UA，保持既有桌面布局及数据origin。窗口启用contextIsolation、sandbox，关闭Node和webview；preload 只暴露 `ximKeyVault.call(method, args)`（方法名由 `e2ee/vault-host.cjs` 的白名单限制，另有只在系统钥匙串失败后才接受的 `relaunch`，由 shell 重开应用）与受限认证媒体回调。
- 密钥IPC（`xim:vault`，`e2ee/vault-host.cjs`）接受本壳创建且存活的窗口主frame；远程页面、子frame、关闭窗口和退出后的迟到调用拒绝。Web worker接线契约见[e2ee/README.md](./e2ee/README.md)。协议9资产已在实际浏览器及Electron各完成140项OPFS恢复；完整跨端、安全和性能验收仍未闭合，不能启用release加密门控。
- 本地协议校验精确host、方法、真实文件路径；不存在的脚本不返回SPA首页，越界符号链接拒绝；HTTP Range向本地文件读取转发。主页面离开app origin时阻止内嵌导航，普通HTTP(S)链接交系统浏览器；不执行任意外部协议。
- 相机/麦克风、通知、剪贴板写和全屏仍走应用现有功能，仅本地主frame允许权限请求和检查。真实摄像头/麦克风、通知权限和平台授权对话框仍需验收。
- 主页面的 HTML 响应带 CSP（`csp.cjs`；`package.json` 缺失、损坏或没有 `ximConnect` 时仍然什么都不放行，但 `app-metadata.cjs` 会 console.warn 说明原因，不打印内容）：脚本只能来自 app://xim 本身（另允许 wasm），不能内联、不能 eval；`connect-src` 只放行本地、blob:/data: 和打包时记录的服务器（`package.json` 的 `ximConnect`）；`object-src`、`base-uri`、`form-action`、`frame-ancestors` 全部禁止。另外要求 Trusted Types（`require-trusted-types-for 'script'; trusted-types default`）：stage 时把 `trusted-types.js` 复制成 `web/xim-trusted-types.js`，并作为 `<head>` 里的第一个脚本；默认策略只放行同源脚本地址（含本源 `blob:`），拒绝把字符串变成 HTML 或脚本。`player.html` 保留自己 meta 里的 CSP，响应头只加 `frame-ancestors 'self'`。
- `stage.cjs` 按 `features/im/config.ts` 同样的规则读取 `EXPO_PUBLIC_OPENIM_CHAT_URL`、`EXPO_PUBLIC_OPENIM_API_URL`、`EXPO_PUBLIC_OPENIM_WS_URL`（必须设置，否则报 `XIM_SERVERS_UNSET` 拒绝暂存；只有本地开发加 `--dev` 或 `XIM_DESKTOP_DEV=1` 时才用 `desktop/server-defaults.json` 里的 127.0.0.1 默认值；`features/im/config.ts` 里写着同样的字面量，`stage.test.cjs` 检查两边一致），每个主机同时放行 https 和 wss，写进 `ximConnect`。暂存时必须用导出 Web 时的同一组值：任何一个地址不在导出的 JS 里，暂存直接失败。对象存储或 LiveKit 不在这几个主机上时，用 `XIM_DESKTOP_CONNECT_ORIGINS`（逗号或空格分隔的 origin）补上，否则页面连不上它们。没有 `ximConnect` 的资源目录，页面连不上任何服务器。同时把聊天服务器地址写进 `ximChat`：密钥保管进程只把群密钥副本发到这个地址（shell 读出后交给 `e2ee/vault-host.cjs`），没有它保管进程不发副本，桌面无法新建群密钥版本或补发历史。还把保管进程的代码和 wasm 在 Web 导出里的位置写进 `ximVault`（来源是 `scripts/prepare-e2ee-web.cjs` 的 `e2eeVault`，wasm 也在 `e2eeRuntimeFiles` 里，导出缺它就拒绝暂存）；没有 `ximVault` 保管进程不启动。
- 「打开」收到的文件：只有常见图片、音视频、PDF、文本和不能带宏的文档（docx/xlsx/pptx、iWork、OpenDocument）会直接用默认应用打开；其他类型（旧版 Office 的 .doc/.xls/.ppt 和带宏的 .docm 等、程序、脚本、`.command`、`.terminal`、`.webloc` 等链接、安装包、磁盘映像、压缩包、网页、svg）只在访达/资源管理器中显示，IPC 返回 `'revealed'`（`e2ee/open-policy.cjs`）。Mac 上文件创建后马上写 `com.apple.quarantine`（`e2ee/quarantine.cjs`，只在 macOS 执行）（格式同浏览器：`0081;<十六进制时间>;XIM;<UUID>`），从访达启动时 Gatekeeper 照常检查；写失败只记日志，不影响打开。

协议与窗口策略参考[Electron protocol](https://www.electronjs.org/docs/latest/api/protocol)、[webContents导航事件](https://www.electronjs.org/docs/latest/api/web-contents)、[session权限处理](https://www.electronjs.org/docs/latest/api/session)。

## Windows 上的设备密钥保护（未处理，需要知道）

Windows 版用 Electron 的 `safeStorage` 保存设备密钥（页面的根密钥同样存这里，只交给密钥保管进程 `e2ee/vault-process.mjs`，不进页面），它在 Windows 上只用 DPAPI：密钥只和当前 Windows 用户绑定，不和应用绑定。同一用户下运行的任何程序都能调用 DPAPI 解出这个密钥，不需要弹窗或确认。macOS 的 Keychain 则会按应用签名限制访问。所以在 Windows 上，同一账户里的恶意程序可以读出 XIM 的设备密钥。

这是平台限制，审查报告（`FRONTEND_SECURITY_REVIEW_2026-12-24.md` 低-8）决定只记录、不处理。如果以后要加强，可选的方向是：用 TPM 支持的密钥（Windows Hello / CNG）包装设备密钥，或者要求输入应用锁密码才能解出密钥。

## 待验证

串行窗口内运行 `node --test desktop/*.test.cjs desktop/e2ee/*.test.cjs`：本目录的 app-metadata、csp、debug-switches、protocol、shell、stage，以及 `e2ee/` 的 file-open-ipc、keyring、media-ipc、open-policy、preload、quarantine、vault-host、vault-service（与 [e2ee/README.md](./e2ee/README.md) 一致）；它们不替代真实Electron、Keychain、OPFS、WASM、媒体权限和签名升级验收。现有测试源码覆盖路径越界、范围请求、资源暂存失败、旧产物保留、窗口来源、导航、权限、退出后IPC拒绝、保管进程的消息和账户文件写入；项数随测试增减，以运行输出为准。实际运行证据见[验收记录](../../docs/openim/XIM_E2EE_VALIDATION_2026-11-26.md)。
