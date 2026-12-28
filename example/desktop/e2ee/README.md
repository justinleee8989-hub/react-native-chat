# XIM macOS 加密密钥模块

开发接线，未安装到当前DMG，也没有访问真实Keychain。维护源码现包含上层desktop/main.cjs与stage.cjs，并接入本模块；账号 Worker/MLS 与媒体桥已有源码接线，当前资产及打包运行仍待串行验证。

## 接入契约

现在的接法（2026-12-28，[设计](../../../docs/openim/DESKTOP_KEY_ISOLATION_DESIGN_2026-12-28.md) 第 1 步）：桌面版的根密钥、账户秘密（SSK 种子、AEK 私钥）、设备签名种子和恢复码都不进页面，由**密钥保管进程**持有。

- `vault-host.cjs`（主进程）：`app.whenReady()` 后由 shell 调 `installKeyVault(...)`，并把它从 `package.json` 读到的 `chat`（`ximChat`）和 `vault`（`ximVault`）一起传入。第一次请求时用 `utilityProcess.fork` 启动 `vault-process.mjs`（服务名 XIM Key Vault），崩溃后下次请求自动重启，退出时结束它。只处理 `xim:vault` 通道，来源必须是本 shell 建立的 XIM 窗口主 frame，方法必须在白名单内；对话框期间页面导航走了，结果不交给新页面。
- 根密钥仍由 `keyring.cjs` 用 safeStorage（异步 API，旧信封照常能读）封存在 `userData/xim-e2ee-keyring/`，主进程只交给保管进程。
- `vault-process.mjs`：加载 stage 记在 `ximVault` 里的 `vault.js` 和 wasm（来源是 `scripts/prepare-e2ee-web.cjs` 的 `e2eeVault`；`features/im/infrastructure/e2ee/desktop-vault/` + wasm 密钥函数），账户文件读写、失败标签和与主进程的消息在 `vault-service.cjs`（有测试），账户记录存 `userData/xim-e2ee-vault/<sha256>.account`（AES-GCM，根密钥加密，每次写入用独立临时文件 + fsync + rename）。
- 页面只拿到**句柄**：24 字节、以 `XIMV` 开头的 `Uint8Array`（秘密）和 `xim-vault:<hex>` 字符串（恢复码）。句柄可以作为参数传回保管进程使用，本身不含秘密。其他记录（群密钥、发件箱、通讯录、首页快照等）由保管进程按作用域 seal/open。
- 需要系统对话框确认的操作（文字由主进程生成，不取自页面，一次只弹一个）：批准新设备配对、给本机登录签名、移除其他设备、显示恢复码。用户点「取消」时页面收到 `e2ee.vaultDeclined`。
- 系统钥匙串拒绝、失败或 2 分钟内没有答复（`keyring.cjs` 的 `XIM_KEYRING`）时，页面收到 `e2ee.keyringUnavailable`。启动时遇到它，会留在启动画面显示提示和「重试」。Electron 会在当前进程里记住这次失败，所以只有这种失败出现过之后，`xim:vault` 才接受 `relaunch`，由 shell 重开应用；有异步接口时，读取失败后不会再用同步接口问第二次。
- 只为本机自己的设备记录签发证书（`certifyDevice` 对不上本机记录就拒绝）。
- `preload.cjs` 只暴露 `ximKeyVault { version: 1, call(method, args) }`，不暴露通用 IPC。保管进程不可用时页面直接失败，不回退到 IndexedDB。
- BrowserWindow 保持 `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`；页面 CSP 还要求 Trusted Types（`../trusted-types.js` 在 stage 时作为第一个脚本注入 index.html，只放行同源脚本地址）。

第 1 步仍把群密钥交给页面使用（第 2 步再改成句柄）。

## 存储边界

`userData/xim-e2ee-keyring/<scope>.key`只存safeStorage加密信封，信封内绑定版本与作用域。新钥先写0600临时文件、fsync、hard-link只增发布，再fsync目录；重试读取已发布钥，绝不覆盖已有钥。缓存的只是一条完成屏障，不持有已完成的明文钥promise。磁盘读有4096字节上限，拒绝符号链接。关闭文件或清理临时文件失败时，未能交付的明文钥缓冲清零；只有本次成功独占创建的临时文件才允许清理，创建失败不能删除预先存在的文件。随机`.pending`文件只包含密文，崩溃后不影响已发布钥；此版本不自动清理它们。

当前打包使用 Electron 45.8.2（`desktop-updates/package.mjs` 的 `electronVersion`，Windows 打包共用；Mac 模板版本不符时拒绝打包），本模块使用其safeStorage异步API（没有时退回同步API），仅封装小型设备钥，不用它处理整库数据。正式发布前仍须确认受支持的Electron运行时和稳定签名身份，实测Keychain授权、升级和不可用恢复。Electron官方说明macOS依赖Keychain及一致代码签名；参考：[safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)。IPC来源校验及沙箱要求参考[官方安全说明](https://www.electronjs.org/docs/latest/tutorial/security)。

## 待运行验证

串行窗口释放后运行 `desktop/*.test.cjs`（app-metadata、csp、debug-switches、protocol、shell、stage）、本目录 `*.test.cjs`（file-open-ipc、keyring、media-ipc、open-policy、preload、quarantine、vault-host、vault-service），以及 `features/im/infrastructure/e2ee/web/browser-keyring.test.mjs` 和 `desktop-vault/vault.test.mjs`（需 `XIM_E2EE_WASM_ASSETS` 指向 wasm-bindgen 输出）。这些只是本地模拟safeStorage/真实WebCrypto的测试，不能代替真实Electron签名、Keychain与worker验收。

## 认证媒体桥（源码未验证）

密钥桥版本仍为 1；`ximEncryptedMedia` 版本为 2。只暴露元数据、短时 capability 和有界认证范围回调；不传文件路径、远端 URL、密钥或通用 IPC。取消用 token/id 传递，AbortSignal 留在页面本地；导航、租约撤销和账号失效取消在途读取，迟到明文清零。只路由 `app://xim/__xim_e2ee_media/`，不启用通用 Service Worker 权限。

本轮新增 `preload.test.cjs`、媒体 IPC/response 及 Web 队列源用例均未运行。完整 [串行验收清单](../../../docs/openim/XIM_E2EE_VALIDATION_2026-11-26.md) 包括真实签名、Keychain、OPFS、seek、后台/全屏和升级保留旧库。
