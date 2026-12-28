# 桌面版密钥移出页面：方案调研与推荐（2026-12-28）

对应 `FRONTEND_SECURITY_REVIEW_2026-12-24.md` 中-2 的长期建议，以及 `SECURITY_REMAINING_DESIGN_2026-12-26.md` §2 的方案 D。第 0、1 步已实现（见 §9），第 2 步未做。路径前缀：C = `react-native-chat/example`（security 分支），S = `chat`（security 分支），E = `C/features/im/infrastructure/e2ee`。

## 1. 结论

推荐 **「密钥保管进程 + 敏感操作由系统确认」**，分三步做，合计约 2 周：

| 步骤 | 内容 | 工作量 |
|---|---|---|
| 0 | 页面加固：Trusted Types、safeStorage 改异步接口、依赖锁定检查 | 约 1 天 |
| 1 | 新开「密钥保管进程」（Electron utilityProcess，跑现有 wasm）。根密钥、账号私钥、签名种子、恢复码、本地封存存储都只在这个进程里；五类敏感操作要用户在系统对话框（或 Touch ID）确认 | 约 1 周 |
| 2 | 群密钥也留在保管进程，页面只拿「会话 + 版本」句柄和明文 | 3–4 天 |

只做到第 1 步就能挡住最严重的后果（冒充本设备、给别人的设备批准登录、把整个账号密钥交给攻击者）。第 2 步看需要再做。

方案 D 原来的写法（「所有密钥和 wasm 放进单独的进程，页面只拿句柄」）**单独做是不够的**，原因见 §3：只要保管进程对页面的请求一律照办，攻击者照样能借它把账号密钥导出到自己的设备上。必须同时给敏感操作加上页面无法伪造的用户确认。

## 2. 现状（代码梳理结果）

**页面里有哪些秘密**（Electron 渲染进程，即 react-native-web 页面）：

| 秘密 | 现在在哪 | 说明 |
|---|---|---|
| 设备根密钥（每个 scope 32 字节） | 磁盘上由 Keychain/DPAPI 包着（`C/desktop/e2ee/keyring.cjs`）；每次页面加载经 IPC `xim:e2ee:device-key` 把原始字节交给页面，页面导入成不可导出的 AES-GCM 后清零（`E/web/browser-keyring.ts:28-35`） | 原始字节会进入页面 |
| 账号记录 `StoredAccount`：`secrets`（SSK 种子 + 全部 AEK 私钥）、`signingSeed`（设备签名私钥）、`recoveryCode` | IndexedDB `xim-e2ee-group-keys`，用根密钥 AES-GCM 封存（`E/web/key-stores.ts:79-117`） | 没有内存缓存，每次发消息、打开群密钥副本、批准登录、配对都整份读出解密（`E/group-keys/session.ts:60-65`），用完不清零 |
| 群密钥 | IndexedDB 封存；内存 `opened` 表在整个会话期间常驻，从不清零（`E/group-keys/group-keys.ts:65`） | |
| 待发消息、通话密钥、文件密钥、配对中的临时密钥 | 页面内存 / IndexedDB 封存 | 文件密钥在消息正文里，和正文同等 |
| 登录凭证、首页预览、草稿 | `localStorage`，用根密钥封存（`C/features/im/infrastructure/storage/sealed-storage.web.ts`） | |

**加解密在哪跑**：页面上的 Web Worker 跑 wasm（`E/web/keys-worker.ts`）。Worker 不保存任何密钥，每次调用由页面把密钥作为参数复制过去。它的作用是让恢复码的密钥派生不卡界面，不是隔离。

**主进程**：只做 Keychain 读写、文件打开、加密媒体流转发；从不接触群密钥和账号密钥。没有用 `utilityProcess`。Electron 45.8.2。窗口已是 `sandbox + contextIsolation`，preload 只暴露四个窄接口。

**用到长期秘密的地方很集中**：`signingSeed`、`secrets`、`recoveryCode` 的实际使用只在 `account-keys.ts`、`pairing.ts`、`group-keys.ts`（3 处）、`session.ts`（1 处）。改成句柄式接口，对共用加密层的改动不大。群密钥的流向全部在 `group-keys.ts` 里（包装、加密、解密、通话密钥）。

**手机端**：同一套共用 TypeScript 也把原始秘密经过 JS 传给原生 Rust（`E/group-keys/native-keys.ts`）。但手机端不渲染网页内容，攻击面不同，本方案不改手机端的行为。

**页面被攻破的可能途径**：我们自己的代码里没有 `dangerouslySetInnerHTML`、`innerHTML`、`eval` 等注入点，React 默认转义，靠一条消息注入脚本的可能性很低。现实的途径是 **被投毒的 npm 依赖**（代码直接打进页面）和 **Chromium 渲染进程漏洞**。

## 3. 关键发现：只隔离密钥不够

页面被攻破后，攻击者不需要拿到密钥本身，只要能「请保管进程帮忙」就能达到同样目的：

1. **配对批准把整个账号交出去**：`pairingApprove(请求, …, secrets, recoveryCode)` 会把账号密钥和恢复码加密发给发起配对的设备。脚本可以拿攻击者设备生成的配对请求调用它，攻击者设备从此拥有完整账号密钥。
2. **登录批准可以替别人签**：服务端 `/e2ee/session/approve`（`S/internal/rpc/chat/e2ee_session.go:35-104`）验证的是「已注册设备的签名私钥签了 `用户 + 设备 + SHA-256(token)`」。它不检查这个待批准 token 是哪台设备登录产生的；12-26 设计里写的「一次性随机数、记下设备 ID」最终没有实现。所以脚本把攻击者的待批准 token 的哈希交给本机签名，再把签名带出去，攻击者用这个签名就能让自己的登录生效。
3. **恢复码**：页面可以直接要恢复码显示。
4. **吊销设备、重置账号密钥**：可以把机主的其他设备踢掉。

这些操作今天在页面里就能做（密钥本来就在页面），所以不是新漏洞；但它说明：**方案 D 如果对页面请求一律照办，几乎挡不住什么**。所以第 1 步必须同时做「敏感操作要用户在页面之外确认」。

## 4. 方案比较

| 方案 | 做法 | 能挡住 | 代价 | 评价 |
|---|---|---|---|---|
| ① 只做页面加固 | Trusted Types、依赖锁定、CSP（已做） | 降低被攻破的概率；被攻破后什么都挡不住 | 约 1 天 | 必做，但不够 |
| ② 浏览器「不可导出密钥」 | 账号私钥用 WebCrypto 的不可导出 Ed25519/X25519 | 理论上密钥本身导不出 | 大：我们的协议在 wasm 里实现，需要原始字节；Chromium 的 X25519 在 133 版才默认开启，Ed25519 的上线状态未确认；群密钥、配对都改不了 | 不可行 |
| ③ 方案 D 原样 | 所有密钥进单独进程，页面拿句柄 | 密钥字节不会被带走 | 2–3 周 | 见 §3：配对批准、登录批准仍可被借用，长期后果挡不住 |
| ④ 整个加密会话搬出页面 | 网络请求、编排、存储全部在单独进程，页面只收发明文 | 和 ⑤ 相同 | 很大：要把登录凭证、网络层搬走，和手机端的共用代码分叉 | 收益与 ⑤ 相同，代价高得多 |
| **⑤ 保管进程 + 系统确认（推荐）** | ③ 的隔离 + 敏感操作由主进程弹系统对话框 / Touch ID 确认，内容由保管进程从请求里解析，不用页面给的文字 | 冒充本设备、批准别人的登录、导出账号密钥、看恢复码、踢掉其他设备都需要用户当面确认；密钥字节带不走 | 约 2 周（分步） | 唯一同时解决「偷密钥」和「借用密钥」的方案 |

**同类应用的做法（参考）**：Signal Desktop 在 2024 年 7 月才把数据库密钥改由 Electron safeStorage（Keychain/DPAPI）保护，此前是明文；该密钥由主进程读取。2024 年的一篇分析指出 Signal Desktop 的身份私钥等都在进程内存里，内存转储能拿到全部密钥。Element 桌面版用 Rust 加密库的 wasm 版本，在页面里运行，IndexedDB 由一把存储密钥加密。也就是说，主流桌面聊天应用目前都把长期密钥放在应用进程或页面里；本方案比它们更进一步。

## 5. 推荐方案细节

### 5.1 进程结构

```
主进程 ──(启动时把根密钥交给)──▶ 保管进程（utilityProcess，Node，跑现有 xim-e2ee wasm）
   │                                   ▲
   │ 核对请求来自本窗口主框架后，        │ MessagePort（只有主进程能发）
   │ 用 MessageChannelMain 建立通道      │
   ▼                                   │
页面（渲染进程） ───────────────────────┘
```

- **为什么用 utilityProcess 而不是主进程**：恢复码派生、批量解密是 CPU 密集操作，放主进程会卡住窗口；保管进程崩了可以重启，不影响主进程。utilityProcess 是带 Node 的子进程，没有沙箱选项，所以里面**只跑我们自己的代码，不加载任何网页内容**。fuses 已经关掉 `RunAsNode`（commit `95824e4`）。
- **为什么用现有 wasm**：`modules/xim-e2ee` 的 wasm 导出和 `KeysPort` 一一对应，在 Node 里也能加载；不用新建 Node 原生模块，也不用改 Rust。
- **根密钥**：safeStorage 只能在主进程调用。主进程读出根密钥后只交给保管进程（通过 `parentPort` 转移），**不再交给页面**；`xim:e2ee:device-key` 通道和 `window.ximEncryptionKeyring` 删除。
- **通道**：页面经 preload 请求通道；主进程用现有 `isTrustedAppFrame` 核对来源后，用 `MessageChannelMain` 建一对端口，一端给保管进程、一端经 `webContents.postMessage` 给页面。页面刷新或保管进程重启后重新领取。

### 5.2 存储搬家

- 账号记录、群密钥、待发消息、联系人核对、设备目录：从页面的 IndexedDB 改为保管进程在 `userData/xim-e2ee-vault/` 下的文件，用根密钥 AES-GCM 封存（沿用现在的封存格式和 AAD）。写入用「临时文件 + 原子改名」，每次写入用独立的临时文件名（顺带修掉 code review 第 9 条）。
- 本地封存存储（登录凭证、首页预览、草稿）：改为调用保管进程的 `sealedGet / sealedSet`。页面仍能看到解出来的值（它要用），但拿不到根密钥。
- **不做数据迁移**：还没有发布过的版本。测试桌面升级后本地密钥不在新位置，需要重新配对或输入恢复码一次。

### 5.3 接口：从「传密钥」改成「按句柄办事」

在共用层引入 `AccountVault` 接口：

- 桌面：实现为到保管进程的 RPC。
- 网页、手机：用现在的 `KeysPort` + 存储包一层进程内实现，**行为不变**。

改动后的要点：

| 现在 | 改为 |
|---|---|
| `newAccount` / `openSecrets` / `rotateAek` / `pairingFinish` 把 `secrets`、`recoveryCode` 返回给调用方 | 结果留在保管进程，只返回公开部分（公钥、证书） |
| `encryptMessage(groupKey, ctx, 明文, signingSeed)` | `encryptMessage(会话, 版本, ctx, 明文)`，签名在保管进程内完成 |
| `unwrapGroupKey(secrets, …)` 返回群密钥 | 第 1 步：返回群密钥（页面暂时还持有群密钥）；第 2 步：只返回句柄 |
| `accountPublic(secrets)`、`signAek`、`certifyDevice`、`signingPublic(seed)` | 不带参数，保管进程用自己持有的账号记录 |
| `approveSignIn` 由页面算 token 哈希后传签名种子 | 页面把 chat token 交给保管进程，保管进程算哈希并签名（需确认，见 5.4） |

`account-keys.ts`、`pairing.ts`、`session.ts` 的编排（网络请求、状态机）留在页面，只把「碰秘密」的那几步换成保管进程调用。

### 5.4 敏感操作要用户在页面之外确认

保管进程收到下列请求时，先请主进程弹出系统对话框（macOS 上支持 Touch ID 时用 `systemPreferences.promptTouchID`），用户同意才执行。对话框文字由保管进程从请求本身解析出来（比如配对请求里的设备型号、核对码），**不用页面传来的说明文字**：

| 操作 | 对话框内容 | 频率 |
|---|---|---|
| 批准另一台设备配对（导出账号密钥） | 「把账号交给新设备：<型号>，核对码 <6 位>」 | 很少 |
| 批准本次登录（自批准） | 「允许这台电脑登录 <账号>？」 | 只在退出后重新登录时 |
| 显示恢复码 | 「显示恢复码？」 | 很少 |
| 吊销其他设备 | 「移除设备 <型号>？」 | 很少 |
| 重置账号密钥 | 「重置加密账户？联系人会看到安全码变了」 | 很少 |

收发消息、打开群密钥、通话、文件不需要确认（页面本来就要显示明文，这部分无法隔离）。

可选的服务端补强（不依赖它也成立）：按 12-26 设计补上「登录时记下设备 ID，批准时要求签名设备就是登录设备」。即使这样，攻击者仍可在登录时冒用本机设备 ID，所以它只是附加检查，主要防线还是 5.4 的确认。

### 5.5 第 2 步：群密钥也留在保管进程

- `opened` 缓存移到保管进程；`decryptMessage` 返回明文，`encryptMessage`、`wrapGroupKey` 都按「会话 + 版本」句柄调用。
- 通话密钥仍要交给页面（LiveKit 的帧加密 worker 在页面里），只在通话期间存在，挂断即丢。
- 文件密钥在消息正文里，正文必须在页面显示，所以不隔离；这和能看到消息内容等价。
- 收益：页面被攻破时偷不走群密钥，不能在脚本被清除后继续解密（需要配合服务器侧拿到密文）。

### 5.6 第 0 步：页面加固

- CSP 加 `require-trusted-types-for 'script'`，先用 report-only 跑一轮，确认 react-native-web、LiveKit、wasm 加载没有违规再强制。
- `safeStorage.isEncryptionAvailable` / `decryptString` 改用异步版本（运行日志里已有弃用警告）。
- 打包前检查依赖锁文件未变（只用 `npm ci`），新增依赖要人工看一遍。
- 删掉 `desktop/e2ee/preload.cjs:19` 过时的注释。

## 6. 挡得住 / 挡不住

**做完第 1 步后，页面被攻破时：**

- 挡得住：拿走根密钥、账号私钥、签名私钥、恢复码；悄悄批准攻击者的登录；悄悄把账号交给攻击者的设备；悄悄踢掉机主的其他设备。脚本被清掉、应用重启后，攻击者什么都不剩。
- 挡不住：脚本存活期间看到页面上的消息，以当前用户身份发消息，偷走当前群密钥（第 2 步后可挡）。这是所有在页面显示明文的聊天应用共有的限制。

**不在本方案范围：** 同一用户下的恶意程序（macOS 上 Keychain 按应用签名限制访问；Windows DPAPI 不防同一用户，已在 `desktop/README.md` 记录）；内存转储。

## 7. 风险与测试

- **保管进程崩溃**：主进程自动重启，页面重新领通道；进行中的请求报错重试。
- **性能**：每条消息一次跨进程调用。MessagePort 直连页面和保管进程，不经主进程转发；历史消息批量解密要改成批量接口。
- **Windows**：同样的结构，确认对话框用系统消息框（没有 Touch ID）。
- **测试**：
  - 单元测试：`AccountVault` 的进程内实现跑现有全部用例；保管进程用 Node 直接测。
  - 新增：页面拿不到根密钥（`window.ximEncryptionKeyring` 不存在）；页面无法在用户不点确认的情况下完成配对批准、自批准、吊销；保管进程重启后可以继续收发。
  - 真机：Mac 和 Windows 桌面各跑一遍登录、配对、收发、通话、文件；小米和 iPhone 回归（共用层改了）。

## 8. 需要你决定的

1. 是否按推荐做，先做第 0、1 步？
2. 第 5.4 的确认方式：Mac 上用 Touch ID（没有指纹时退回系统对话框），还是一律系统对话框？
3. 服务端是否同时补上「批准时核对登录设备」这条附加检查？

## 9. 实施记录（2026-12-28，第 0、1 步）

用户的选择：先做第 0、1 步；确认方式一律用系统对话框（Mac 和 Windows 都是，不用 Touch ID）；服务端核对登录设备的补充检查不在这次范围。

### 9.1 改了什么

- **第 0 步**
  - CSP 直接强制 `require-trusted-types-for 'script'; trusted-types default`（C/desktop/csp.cjs）。没有先跑 report-only：扫过导出包，页面代码不用 HTML 注入，`innerHTML` 只出现在 React-DOM 内部，`eval` 已经被 CSP 挡住。
  - 默认策略 C/desktop/trusted-types.js 只放行同源脚本地址（包括 `blob:` 加本源），拒绝把字符串变成 HTML 或代码。stage 时作为第一个脚本注入 index.html（C/desktop/stage.cjs）。
  - safeStorage 改用异步接口（C/desktop/e2ee/keyring.cjs），没有异步接口时退回同步接口，旧信封照常能读。
  - 过时的 preload 注释随旧桥一起删除。依赖锁定检查写进了 C/desktop/README.md「暂存与打包」：只用 `npm ci`，锁文件有改动就先人工看新增和升级的包，没有新增脚本。
- **第 1 步**
  - 保管进程：C/desktop/e2ee/vault-process.mjs（utilityProcess，服务名 XIM Key Vault）加载打包里的 `web/xim-e2ee/v9/vault.js`。
  - 保管逻辑：E/desktop-vault/vault.ts，与平台无关，可以在 Node 里测试。
  - 主进程：C/desktop/e2ee/vault-host.cjs。负责启动和重启保管进程，提供 `xim:vault` 通道（核对来源 frame 和方法白名单），从 safeStorage 取根密钥只交给保管进程，并弹出系统对话框（一次一个，文字由主进程生成）。旧的 `e2ee/ipc.cjs`（把根密钥交给页面）已删除。
  - preload 只暴露 `ximKeyVault { version: 1, call }`。
  - 页面一侧：
    - E/web/desktop-vault-client.ts：桌面版的 KeysPort 全部走保管进程；
    - browser-keyring.ts 改成 `deviceSealer`：桌面由保管进程 seal/open，浏览器仍用 IndexedDB 里的不可导出密钥；
    - key-stores.ts：桌面版的账户记录存在保管进程的文件里；
    - sealed-storage.web.ts 改用 sealer；
    - 用户在对话框点「取消」时，页面提示 `e2ee.vaultDeclined`。
  - 共用层：KeysPort 增加 `generateSecret`（保管进程返回句柄，手机和浏览器返回原始字节），以及可选的 `revealRecoveryCode`。新设备的签名种子和证书密钥都改用 `generateSecret` 生成。
  - 资源：C/scripts/prepare-e2ee-web.cjs 增加 `vault.js` 和 `package.json {"type":"module"}`，并列入 stage 必需文件。

### 9.2 与 §5 的差异

- 页面和保管进程之间**经主进程转发**（`ipcRenderer.invoke` → 主进程 → `child.postMessage`），没有用 MessagePort 直连。这样主进程能在每次请求时核对来源 frame，并在对话框期间页面导航后丢弃结果。代价是每次调用多一跳，目前收发、首页解密没有感到变慢。需要时可以再改成直连加批量接口。
- 第 1 步的群密钥照旧交给页面使用（§5.5 第 2 步再改）。
- `certifyDevice` 只给本机自己的设备记录签发证书（对不上就拒绝），不弹对话框。注销本机（吊销自己的设备）不弹对话框，吊销其他设备要弹。

### 9.3 验证

- 单元测试：
  - test:openim 1014/1014；
  - desktop 60/60，新增 vault-host 6 项、preload 保管桥 1 项，Trusted Types 和 stage 的断言；
  - test:im-ui 700/700；
  - vault.test.mjs 5/5：在真实 wasm 上跑「开启加密 / 恢复 / 配对批准 / 吊销 / 显示恢复码」，页面只拿到句柄，伪造的句柄和明文秘密都会被拒绝；
  - tsc：只有 SessionGuard.tsx、ProductPage.tsx 两个原有错误，与本次无关；
  - eslint：通过。
- 真机，Mac 桌面开发运行，本地 docker 栈，服务端用 sec3/sec5 镜像：
  - `window.ximEncryptionKeyring` 不存在，`ximKeyVault` 存在；Trusted Types 默认策略生效；CSP/TT 违规为 0。
  - 新账号首次开启加密：账户只写入 `userData/xim-e2ee-vault/*.account`（439 字节密文）。
  - 显示恢复码：系统对话框点「取消」后页面提示没有同意，点「允许」后显示恢复码。
  - 退出后重新登录：弹出「允许这台电脑登录」，点「允许」进入，点「取消」留在登录页并提示。
  - 和小米（sec-a）互发消息：双向都能解密。
  - 小米用「添加账号」作为新设备请求配对，桌面粘贴文字版：
    - 核对通过，弹出「把你的加密账户交给另一台设备？」（设备编号与页面上一致），点「允许」后小米完成配对，桌面设备列表显示 2 台；
    - 移除小米设备时弹出系统对话框，点「取消」后设备仍在。
  - 签名包的 `app.asar` 用模板直接运行：保管进程能从 asar 里加载 ESM 和 wasm，generateSecret、seal（经 safeStorage 取根密钥）都正常。
- 测试中遇到的环境问题（不是应用问题）：
  - 本地栈原先用的是 push7/push6 镜像，不要求登录批准，所以不会出现登录对话框。已切换到 sec 镜像。
  - Android 测试包的服务器地址是 127.0.0.1，局域网桌面包是 192.168.2.238。配对请求绑定服务器地址，两者之间被正确拒绝；改用 127.0.0.1 桌面包后测试通过。
  - 同一账号在两个 Mac 桌面实例登录时，后登录的实例会挤掉前一个的 token（服务端每个平台只保留一个会话）。
  - 后台窗口里配对二维码会停止（页面切到后台时有意取消），需要保持窗口在前台。
- 小米回归：用同一套代码重新打 Android 包（versionCode 不变，覆盖安装），已登录的 sec-a 账号保持可用。和桌面 sec-w 之间：
  - 互加好友，双向文字都能解密；
  - 桌面发出的文件，小米能解密并交给系统打开；
  - 小米发起音视频通话，桌面接听后双方计时一致，挂断正常。桌面提示没有麦克风，是因为 Mac mini 本身没有麦克风。
  - 桌面重启后，保管进程重新读回账户，可以直接继续收发。
- 一个测试环境问题：本地栈发给客户端的 LiveKit 地址是局域网 IP，127.0.0.1 桌面包的 `ximConnect` 里没有这个地址，第一次接听被 CSP 拦下（显示「无法连接通话服务」）。把它加进开发运行的 `ximConnect` 后就正常了。正式打包时，这种地址用 `XIM_DESKTOP_CONNECT_ORIGINS` 补上（README 已有说明）。
- iPhone 回归：用同一套代码重新编译 iOS 测试包（XIM本地，局域网服务器）并覆盖安装，已登录的 Alice 账号保持可用，历史消息能解密。和小米（sec-a）之间：
  - 双向文字都能解密；
  - 小米发起音视频通话，iPhone 接听后双方都接通，挂断正常；
  - 已收到的加密文件点开后，用 Quick Look 显示内容。第一次打开显示「文件暂时无法打开」，原因是本地栈给出的下载地址是 127.0.0.1:10005，iPhone 连不到（12-26 已查明的环境问题）。临时叠加 `compose.lan-minio.yaml` 后能正常打开，测完已恢复。
- 签名包（127.0.0.1 版 `XIM Sec Test.app`，Team 57W2T4QX6D，未公证），双击打开，数据目录与开发运行相同：
  - 第一次打开时 macOS 弹出 Keychain 授权框。原因是「XIM Sec Test Safe Storage」这一项原先由别的签名创建，签名包要读它，需要用户同意。
  - 用户点「允许」后，页面一直停在「正在准备消息」。退出重开后不再弹框，直接进入会话列表。
  - 签名包里历史消息能解密；和小米（sec-a）双向文字都能解密。
  - 「查看恢复码」弹出系统对话框，点「取消」后页面提示没有同意。
- 第一次打开「卡在启动画面」，后续已处理（见 §9.4）。当时的判断依据是后台截图，后来发现窗口被挡住时 Chromium 不重绘，截到的是旧画面，所以那次是否真的卡住已无法确认。
- 没有测：Windows 实机。

### 9.4 钥匙串读不出时的提示和重试（2026-12-28）

**问题**：读根密钥一路都没有超时。macOS 钥匙串弹框没人处理、被取消，或者调用不返回时，页面只会一直显示「正在准备消息…」。

**改动**
- C/desktop/e2ee/keyring.cjs：
  - 每次系统钥匙串调用最多等 2 分钟（`keyringTimeoutMs`）。30 秒不够：实测用户看到密码框再输完密码就超过了 30 秒。
  - 拒绝、失败、超时都报 `XIM_KEYRING`。
  - 有异步接口时，读取失败不再退回同步接口重试。原来的退回会让 macOS 再弹一次钥匙串框（日志里能看到连续两次 `userCanceledErr`）。
- vault-host.cjs：
  - 把这类失败告诉保管进程和页面（标记 `Keyring`）。
  - Electron 会在当前进程里记住这次失败：钥匙串解锁后，同一进程里再读仍然失败，重开应用才好。所以本次运行出现过钥匙串失败后，页面可以请求 `relaunch`（`app.relaunch()`），没出现过就拒绝。
- 页面一侧：
  - `callVault` 把 `Keyring` 转成 `e2ee.keyringUnavailable`。
  - 启动恢复已保存的登录时遇到它，不跳登录页（重新登录同样要用这把密钥），留在启动画面显示 `startup.keyringFailed` 和「重试」。
  - 桌面版的「重试」会重开应用，其他平台照旧调用 `retryRestore`。

**验证**
- 单元测试：
  - desktop 63/63，新增钥匙串拒绝、不可用、超时后下次重试、异步失败不再同步重试、`Keyring` 标记、`relaunch` 只在失败后允许；
  - test:openim 997/997；
  - test:im-ui 701/701，新增 SessionGuard 的提示和重试；
  - tsc 只有原有的 3 个错误；
  - eslint 通过。
- 真机：Mac 签名包和开发运行，先锁住登录钥匙串（`security lock-keychain`），再打开：
  - 密码框点「取消」：启动画面显示提示和「重试」，不再一直转圈。
  - 点「重试」：应用重开，再次弹出密码框；输入密码后进入会话列表。
  - 密码框直接输入密码：正常进入。
  - 30 秒超时那一版：输密码太慢时先显示了失败。之后改成了 2 分钟。
- 「异步失败不再同步重试」已重新打包实测：锁住钥匙串后启动，只弹一个密码框；点「取消」后日志里只有一次 `userCanceledErr`，没有同步接口调用（改之前是两次取消加一次同步调用）。点「重试」后应用重开，输入密码进入会话列表。
