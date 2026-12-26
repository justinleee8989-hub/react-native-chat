# XIM macOS 加密密钥模块

开发接线，未安装到当前DMG，也没有访问真实Keychain。维护源码现包含上层desktop/main.cjs与stage.cjs，并接入本模块；账号 Worker/MLS 与媒体桥已有源码接线，当前资产及打包运行仍待串行验证。

## 接入契约

现在的接法（2026-12-26）：页面里只有 `features/im/infrastructure/e2ee/web/browser-keyring.ts` 使用这个桥。桌面版（UA 带 `XIM-Desktop/`）的根密钥不再放 IndexedDB（Electron 会把不可导出密钥的原始字节写进 profile 的 LevelDB 文件），而是每次加载页面向主进程领取一次 Keychain 保护的 32 字节，导入成不可导出的 AES-GCM 密钥后立即清零；删除走 `removeDeviceKey`。桥不存在时直接失败，不回退到 IndexedDB。下面关于 worker、OPFS、MLS 的旧描述已删除，那套方案在 12-02 改为群密钥后不再使用。

- 主进程在 `app.whenReady()` 后调用 `installEncryptionKeyring({ app, ipcMain, safeStorage, isTrustedWebContents })`。回调只接受由该shell建立且尚未销毁的XIM窗口；退出/重建前调用返回的释放函数。
- BrowserWindow保持 `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`，使用本目录 `preload.cjs`（已有preload时合并固定API，不转发整个ipcRenderer），本地页面仍为 `app://xim`。导航到远端后IPC拒绝；只接受主frame。

## 存储边界

`userData/xim-e2ee-keyring/<scope>.key`只存safeStorage加密信封，信封内绑定版本与作用域。新钥先写0600临时文件、fsync、hard-link只增发布，再fsync目录；重试读取已发布钥，绝不覆盖已有钥。缓存的只是一条完成屏障，不持有已完成的明文钥promise。磁盘读有4096字节上限，拒绝符号链接。关闭文件或清理临时文件失败时，未能交付的明文钥缓冲清零；只有本次成功独占创建的临时文件才允许清理，创建失败不能删除预先存在的文件。随机`.pending`文件只包含密文，崩溃后不影响已发布钥；此版本不自动清理它们。

当前打包使用 Electron 45.8.2（`desktop-updates/package-win.mjs` 的 `electronVersion`，macOS 模板见 `package.mjs`），本模块使用其safeStorage同步API，仅封装小型设备钥，不用它处理整库数据。正式发布前仍须确认受支持的Electron运行时和稳定签名身份，实测Keychain授权、升级和不可用恢复。Electron官方说明macOS依赖Keychain及一致代码签名；新版本已有异步API，升级时再对齐：[safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)。IPC来源校验及沙箱要求参考[官方安全说明](https://www.electronjs.org/docs/latest/tutorial/security)。

## 待运行验证

串行窗口释放后运行 `desktop/*.test.cjs`（csp、debug-switches、protocol、shell）、本目录 `*.test.cjs`（file-open-ipc、keyring、media-ipc、open-policy、preload），以及 `features/im/infrastructure/e2ee/web/browser-keyring.test.mjs`。这些只是本地模拟safeStorage/真实WebCrypto的测试，不能代替真实Electron签名、Keychain与worker验收。

## 认证媒体桥（源码未验证）

密钥桥版本仍为 1；`ximEncryptedMedia` 版本为 2。只暴露元数据、短时 capability 和有界认证范围回调；不传文件路径、远端 URL、密钥或通用 IPC。取消用 token/id 传递，AbortSignal 留在页面本地；导航、租约撤销和账号失效取消在途读取，迟到明文清零。只路由 `app://xim/__xim_e2ee_media/`，不启用通用 Service Worker 权限。

本轮新增 `preload.test.cjs`、媒体 IPC/response 及 Web 队列源用例均未运行。完整 [串行验收清单](../../../docs/openim/XIM_E2EE_VALIDATION_2026-11-26.md) 包括真实签名、Keychain、OPFS、seek、后台/全屏和升级保留旧库。
