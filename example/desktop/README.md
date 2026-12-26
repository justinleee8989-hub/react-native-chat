# XIM macOS 桌面壳

状态（2026-11-27）：维护源码已完成实际Electron37.2.6的140项OPFS恢复、Keychain跨进程恢复和受限媒体协议播放验证；完整应用构建及签名升级验收继续。没有修改现有DMG。

`main.cjs`是Electron入口，`shell.cjs`负责窗口生命周期、权限及Keychain IPC，`protocol.cjs`只读取随包Web资源。`e2ee/`保留设备密钥模块与preload。该入口仅支持macOS；其他平台必须另行实现安全存储后再开放。

## 暂存与打包

前端导出和桌面打包遵守本机串行构建规则；启动前确认其他Metro、前端构建和相关进程已结束。每次执行前检查当前进程和其他会话；旧8081保留要求已由用户开放验证窗口取代，仍不擅自结束其他任务。

在example目录执行，三个参数必须显式传入：

```sh
node desktop/stage.cjs /absolute/path/to/completed-web-export /absolute/path/to/new-app-resources 1.0.0-beta.5
```

版本只是调用示例，发布时按实际版本填写。输入必须是同一份源码完成的Web导出，包含index.html；输出父目录必须存在，输出本身必须不存在。脚本拒绝递归复制到输入内部、符号链接和特殊文件；仅复制维护的shell/preload/Keychain源码与Web导出，生成package.json。不复制测试、依赖、签名或凭证，不覆盖已有应用。之后由现有macOS签名/公证流程使用该资源目录；本脚本不签名、不上传。

先前产物使用Electron37.2.6，当前接线针对其同步safeStorage接口。该目录没有安装或升级Electron；发布前要单独核对受支持运行时、API兼容性和稳定的签名/Bundle ID/userData目录，确保升级可读取旧Keychain包装密钥。禁止通过换目录或生成新钥掩盖旧数据库打不开。

## 运行边界

- 仍使用app://xim和XIM-Desktop UA，保持既有桌面布局及数据origin。窗口启用contextIsolation、sandbox，关闭Node和webview；preload 只暴露固定密钥请求与受限认证媒体回调。
- 密钥IPC接受本壳创建且存活的窗口主frame；远程页面、子frame、关闭窗口和退出后的迟到调用拒绝。Web worker接线契约见[e2ee/README.md](./e2ee/README.md)。协议9资产已在实际浏览器及Electron各完成140项OPFS恢复；完整跨端、安全和性能验收仍未闭合，不能启用release加密门控。
- 本地协议校验精确host、方法、真实文件路径；不存在的脚本不返回SPA首页，越界符号链接拒绝；HTTP Range向本地文件读取转发。主页面离开app origin时阻止内嵌导航，普通HTTP(S)链接交系统浏览器；不执行任意外部协议。
- 相机/麦克风、通知、剪贴板写和全屏仍走应用现有功能，仅本地主frame允许权限请求和检查。真实摄像头/麦克风、通知权限和平台授权对话框仍需验收。
- 主页面的 HTML 响应带 CSP（`csp.cjs`）：脚本只能来自 app://xim 本身（另允许 wasm），不能内联、不能 eval；`connect-src` 只放行本地、blob:/data: 和打包时记录的服务器（`package.json` 的 `ximConnect`）；`object-src`、`base-uri`、`form-action`、`frame-ancestors` 全部禁止。`player.html` 保留自己 meta 里的 CSP，响应头只加 `frame-ancestors 'self'`。
- `stage.cjs` 按 `features/im/config.ts` 同样的规则读取 `EXPO_PUBLIC_OPENIM_CHAT_URL`、`EXPO_PUBLIC_OPENIM_API_URL`、`EXPO_PUBLIC_OPENIM_WS_URL`（未设置时用同样的本地默认值），每个主机同时放行 https 和 wss，写进 `ximConnect`。暂存时必须用导出 Web 时的同一组值：任何一个地址不在导出的 JS 里，暂存直接失败。对象存储或 LiveKit 不在这几个主机上时，用 `XIM_DESKTOP_CONNECT_ORIGINS`（逗号或空格分隔的 origin）补上，否则页面连不上它们。没有 `ximConnect` 的资源目录，页面连不上任何服务器。
- 「打开」收到的文件：只有常见图片、音视频、PDF、文本和 Office/iWork 文档会直接用默认应用打开；其他类型（程序、脚本、`.command`、`.terminal`、`.webloc` 等链接、安装包、磁盘映像、压缩包、网页、svg）只在访达/资源管理器中显示，IPC 返回 `'revealed'`（`e2ee/open-policy.cjs`）。Mac 上文件创建后马上写 `com.apple.quarantine`（格式同浏览器：`0081;<十六进制时间>;XIM;<UUID>`），从访达启动时 Gatekeeper 照常检查；写失败只记日志，不影响打开。

协议与窗口策略参考[Electron protocol](https://www.electronjs.org/docs/latest/api/protocol)、[webContents导航事件](https://www.electronjs.org/docs/latest/api/web-contents)、[session权限处理](https://www.electronjs.org/docs/latest/api/session)。

## Windows 上的设备密钥保护（未处理，需要知道）

这个入口的 Keychain 部分只支持 macOS。Windows 版如果改用 Electron 的 `safeStorage` 保存设备密钥，要知道它在 Windows 上只用 DPAPI：密钥只和当前 Windows 用户绑定，不和应用绑定。同一用户下运行的任何程序都能调用 DPAPI 解出这个密钥，不需要弹窗或确认。macOS 的 Keychain 则会按应用签名限制访问。所以在 Windows 上，同一账户里的恶意程序可以读出 XIM 的设备密钥。

这是平台限制，审查报告（`FRONTEND_SECURITY_REVIEW_2026-12-24.md` 低-8）决定只记录、不处理。如果以后要加强，可选的方向是：用 TPM 支持的密钥（Windows Hello / CNG）包装设备密钥，或者要求输入应用锁密码才能解出密钥。

## 待验证

串行窗口内依次运行protocol.test.cjs、shell.test.cjs及e2ee/keyring.test.cjs；它们不替代真实Electron、Keychain、OPFS、WASM、媒体权限和签名升级验收。现有测试源码覆盖路径越界、范围请求、资源暂存失败、旧产物保留、窗口来源、导航、权限与退出后IPC拒绝，已运行26项全部通过。实际运行证据见[验收记录](../../docs/openim/XIM_E2EE_VALIDATION_2026-11-26.md)。
