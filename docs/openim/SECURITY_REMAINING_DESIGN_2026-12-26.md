# 剩下三个安全问题：对照现有代码的方案比较（2026-12-26）

对应 `FRONTEND_SECURITY_REVIEW_2026-12-24.md` 的中-2 和两条「服务-说明」。本文只做调研，没有改代码。路径前缀：S = `chat`（security 分支），O = `open-im-server`（security 分支），C = `react-native-chat/example`（security 分支）。

## 1. 新设备没批准也能用账号

### 现状（比审查报告写的更严重）

- 密码（或验证码）登录后，服务端立即发一个完整可用的聊天凭证。是否暂缓发 IM 凭证（`deferIM`）由客户端自己决定（S `internal/api/chat/chat.go:185-210`），改过的客户端不带它就能直接拿到 IM 凭证。
- 只凭聊天凭证就能调这些接口（S `internal/api/chat/start.go`）：
  - 改密码（`/account/password/change`）：攻击者知道旧密码，可以改掉密码并让所有凭证失效，把机主锁在外面；
  - 把机主的其他设备踢下线（`/user/devices/sign_out`）、注销账号（`/user/delete`）、开关两步验证；
  - 改资料、搜索用户、`/friend/search`、通话令牌等。
- 登录本身还有副作用：会取消待注销的账号（S `internal/rpc/chat/login.go:586`），把攻击者的设备加进两步验证的信任列表（S `internal/rpc/chat/presence_twostep.go:245`）。
- 不能用「设备注册成功」当作批准的证明：已经注册过的设备再次注册时不需要新证明（S `internal/rpc/chat/e2ee_device.go:36-39`），而设备证书通过 `device/find` 是公开的。
- 另外发现：忘记密码后重置密码（`ResetPassword`）不会让已有凭证失效，只有修改密码会（S `internal/rpc/chat/password.go:109`）。

### 方案比较

| 方案 | 做法 | 评价 |
|---|---|---|
| A：凭证里加 scope | 登录发「待批准」JWT，批准后换发正式凭证 | 每个接口都要处理 scope，客户端要在流程中途换凭证。改动面大 |
| **B：复用 Redis 里的凭证状态（推荐）** | 凭证字符串不变。Redis 哈希 `CHAT_UID_TOKEN_STATUS:<uid>` 里每个凭证已经有状态值，现在的中间件只接受 Normal，其他值一律拒绝（S `internal/api/mw/mw.go:59-79`）。新增状态 Pending：所有接口自动拒绝，只有批准流程需要的几个接口用单独的中间件放行 | 默认全部关闭，不会漏接口；升级是一次原子写；不用换凭证 |
| C：只拦 `/account/im_token` | 服务端忽略 `deferIM`，没批准就不发 IM 凭证 | 改密码、踢设备、注销等接口仍然开放，不可接受 |

### 推荐做法（B）的细节

1. 登录时，账号已有加密账户且本设备不是已激活设备的，凭证状态写成 Pending，并记下设备 ID。第一次登录、还没有加密账户的照常发 Normal。
2. Pending 凭证只能调：
   - `/e2ee/key/account/get`、`/e2ee/device/find`；
   - 配对相关的 `pair`、`pair/signal`、`pair/inbox`；
   - `/e2ee/device/register`、`/e2ee/account/reset`（本身还要邮箱或短信验证码）；
   - 新增的 `/e2ee/session/approve`。
3. `/e2ee/session/approve`：服务端发一个一次性随机数，客户端用设备签名密钥（DSK，ed25519）对「随机数、用户 ID、设备 ID、凭证哈希」签名。服务端用已注册、未吊销的 `DskPub` 验证通过后，把状态改成 Normal。这样批准和这次登录、这台设备绑定在一起，抄公开证书没有用。
4. `/account/im_token` 要求 Normal；取消待注销、加入两步验证信任列表都挪到批准成功之后。
5. 客户端要做的改动：
   - Rust/wasm/原生层新增一个「对挑战签名」的导出（现在只有专用的签名函数，C `features/im/infrastructure/e2ee/group-keys/wasm-keys.ts`）；
   - 注册或恢复之后调一次 approve；
   - 去掉「出错或非安全页面时直接领取 IM 凭证」的兜底（C `features/im/application/store.ts:495-517`）。
6. 顺手修：`ResetPassword` 让所有凭证失效。
7. 附带收益：以后可以让旧设备「拒绝这次登录」，删掉这一个凭证即可。

**改完后，只知道密码的人能做的：** 确认账号存在；向机主的设备发配对请求（需要限频，旧设备上要显示设备型号和位置）；读到加密封存的恢复数据（离线猜测的难度取决于恢复码强度，需要限制尝试次数）。拿不到 IM 凭证，踢不了设备，改不了密码和资料。同时拿到密码和邮箱验证码的人可以走「重置安全信息」，这是保留的找回路径，联系人会看到安全码变了。

不需要迁移：还没有发布过的版本。

## 2. 桌面版设备密钥（中-2）

### 现状

- 审查报告说「页面能拿到原始设备密钥」，依据的 Keychain 接口（C `desktop/e2ee/preload.cjs`）实际上没有任何页面代码调用。它是 11 月 MLS 方案的遗留，12-02 改成群密钥方案后上层调用被删掉了，只剩主进程和 preload 的部分（`desktop/e2ee/README.md` 已过时）。
- 桌面版实际和网页版一样，用 `browser-keyring.ts` 在 IndexedDB 里存一把「不可导出」的 AES 密钥（C `features/im/infrastructure/e2ee/web/browser-keyring.ts:25-52`）。它是根密钥，封存了：
  - 账号密钥、签名种子、恢复码、群密钥、待发消息、联系人核对状态（`web/key-stores.ts:73`）；
  - 保存的登录凭证、应用锁哈希、草稿、首页预览（`storage/sealed-storage.web.ts:23`）。
- **实测：** 用 Electron 45.8.2 把一把标记为不可导出的已知密钥存进 IndexedDB，再搜磁盘，32 字节原样出现在 `userData/IndexedDB/…leveldb/000003.log` 里。也就是说，桌面版的根密钥以明文躺在用户目录，备份、同一用户下的任何程序都能复制走，然后离线解开所有封存的数据。

### 方案比较

| 方案 | 做法 | 评价 |
|---|---|---|
| **A：接上 Keychain（推荐）** | 只改 `browserDeviceKey` 一处：桌面上改为向主进程领取 Keychain 保护的 32 字节，导入成不可导出的 CryptoKey 后清零，内存里缓存。主进程接口已经在，签名也对得上 | 改动小；密钥离开 profile 文件，由 Keychain 按应用签名保护。原始字节会短暂进入页面，但页面被攻破时本来就能直接用这把密钥 |
| B：主进程包装/解包 | IndexedDB 里存包装过的密钥，主进程负责解包 | 最终还是要把密钥或解包密钥交给页面，和 A 暴露面一样，零件更多 |
| C：只删没人用的接口 | 保留 browser-keyring | 根密钥继续明文在磁盘上，只有把桌面版当作「浏览器」接受时才行 |
| D：所有密钥和 wasm 放进单独的进程 | 页面只拿句柄和明文 | 唯一能防页面被攻破后偷走长期密钥的方案，但要另起一套存储和 worker，改动很大，留到以后 |

### 推荐做法（A）的细节

- 页面刷新、多窗口：重新领取即可，主进程的 `readOrCreate` 是幂等的。
- 切换账号：密钥按账号分开（scope）。重置和退出时已经会调删除。
- Keychain 不可用或签名变了：直接失败，不回退到明文（还没发布，不存在锁死老用户的问题）。
- 前提：Electron fuses 和 asar 完整性校验已在 security 分支开启（commit `95824e4`），否则同一用户的程序可以借 `RunAsNode` 绕过 Keychain 的应用限制。
- Windows：safeStorage 只有 DPAPI，只防离线拷贝，不防同一用户的程序；仍比明文好，照样用（`desktop/README.md` 已记录）。
- 顺手修：网页版 `sealed-storage.web.ts` 在密钥丢失时应像手机端一样清掉旧值，而不是永远打不开。
- 删除 `desktop/e2ee/README.md` 里过时的描述。

## 3. 非好友可以直接发消息

### 现状

- `friendVerify: false`（O `config/openim-rpc-msg.yml`）。黑名单不受这个开关影响，在服务端单聊里始终生效（O `internal/rpc/msg/verify.go:74-79`，错误码 1302）。
- 打开 `friendVerify` 后的检查（O `verify.go:81-88`）只看单聊，从本地缓存查，不发 HTTP 请求；错误码 1303。管理员、通知类消息、系统账号不受影响。
- 加密相关流量：密钥交换和设备配对走 chat 的 HTTP，通话信令是业务通知，都不受影响。但加密消息本身，以及撤回和编辑控制消息、正在输入、通话记录，都是单聊消息，会受影响。
- 客户端没有 1302、1303 的提示文字，用户只看到通用的「发送失败」（C `shared/error-message.ts`）。

### 方案比较

| 方案 | 做法 | 评价 |
|---|---|---|
| A：全局 `friendVerify: true` | 改一行配置 | 几乎零开销；但所有人一刀切，没有选择 |
| B：发送前 webhook 调 chat 检查 | 用 OpenIM 的 beforeSendSingleMsg | 不推荐：每条单聊多一次同步 HTTP，chat 再去 OpenIM 拉好友列表；chat 的 webhook 请求体上限是 16 KB，大的加密消息会被拒；这个 OpenIM 版本的 `failedContinue` 没有被任何代码读取，webhook 出错一律拒绝，chat 一挂所有单聊都发不出去 |
| OpenIM 的 `GlobalRecvMsgOpt` | 用户级接收开关 | 不分发送者，一律静默丢弃，不能用 |
| **C：在我们的 OpenIM 分支里打一个小补丁（推荐）** | 用户设置「谁可以给我发消息：所有人 / 仅好友」存在 chat（和通话设置同一套），同步到 OpenIM 用户记录；`verify.go` 改成「全局开关打开，或者接收方选了仅好友」时做好友检查 | 每个人可以自己选；开销和失败方式与 A 相同，只多一次本地缓存查询；返回标准 1303。服务端约 10 个文件，客户端设置页加一项，大约 1–2 天 |

### 需要你决定的

1. 要不要给用户这个选择（C），还是先直接全局只许好友发消息（A）。通话现在只有「仅好友 / 不允许」两档，按一致性看默认可以设成仅好友。
2. 不再是好友之后，撤回和编辑自己的旧消息、通话记录要不要放行。
3. 不论选哪个，都要给 1302、1303 加上提示文字。

## 建议的顺序

1. 新设备登录（方案 B）：只要密码泄露就有影响，而且现在能改密码、注销账号，风险最实际。
2. 桌面密钥（方案 A）：根密钥明文在磁盘上已经实测确认，改动集中在一处。
3. 发消息权限：先由你决定 A 还是 C。

## 实施记录（2026-12-26）

第 1、2 项已按推荐方案实现；第 3 项等你决定。

### 新设备登录要批准（方案 B）

- 服务端（chat，security 分支）：
  - 账号有加密账户时，登录拿到的 chat token 标为待批准（`PendingChatToken = 100`），响应带 `approvalRequired`。这种登录不发 IM token。
  - 待批准 token 只能访问配对、找设备、注册设备、取恢复包、重置加密账户和 `/e2ee/session/approve` 这几个接口。其它接口（包括 `/account/im_token`、`/user/*`、改密码、注销、两步验证）一律返回 1002。
  - `/e2ee/session/approve`：由账号下一台活跃设备签名批准，服务端按顺序检查：
    1. 设备证书由当前 SSK 签发；
    2. 设备签名密钥（ed25519）签了 `"xim/session-approve/v1\0" + 用户 + 设备 + SHA-256(token)`。
  - 检查通过后用 Lua 脚本把 token 从待批准原子地改成正常。待注销的取消也挪到了批准之后。
  - 找回密码（`ResetPassword`）现在会作废该账号所有旧 token。
- 客户端：
  - Rust 模块加了 `sign_session_approval`，web（wasm）和 iOS/Android（uniffi）都已重建。签名与 Go 的测试向量逐字节一致。
  - 登录后，如果本机还有有效设备密钥，自动批准后再取 IM token；否则进入「确认新设备登录」页，配对、恢复码或重置成功后再批准。
  - 不再有「不知道就照常登录」的兜底：页面无法运行加密时直接提示错误。
- 验证：
  - 本地栈接口检查 15/15 通过（`approval-check.py`）：待批准 token 被各接口拒绝；伪造签名被拒，token 仍保持待批准；无加密的新账号照常登录；找回密码后旧 token 失效。
  - 真机：小米退出后重新登录，自动自批准，直接进入。
  - 桌面全新环境登录同一账号，进入批准页；小米点「核对」并输入 6 位码后，桌面进入，能解密群消息、能发消息。Redis 里该 token 从 100 变为 0，未批准的那次登录仍是 100。

### 桌面根密钥放进钥匙串（方案 A）

- 桌面版（UA 含 `XIM-Desktop/`）的设备根密钥改由 preload 桥 `ximEncryptionKeyring` 从 macOS 钥匙串（safeStorage）读取。导入成不可导出的 AES-GCM 密钥后，原始字节立即清零。没有桥时直接报错，不再写进 IndexedDB。
- 验证：
  - 桌面 userData 下 `xim-e2ee-keyring/*.key` 是 safeStorage 的 `v10` 密文；IndexedDB `xim-e2ee-keyring` 没有密钥表。
  - 重启后仍是登录状态，历史消息能解密。

### 注意

- Windows 桌面目前没有安装这个桥（`installEncryptionKeyring` 只在 darwin 装）。在 Windows 上装好之前，Windows 版会因为找不到桥而无法使用加密，需要 Windows 会话补上（DPAPI / safeStorage）。
- 配对码里绑定了服务器地址。测试时两台设备必须用同一个服务器地址：小米走 adb reverse 的 `127.0.0.1`，桌面也要用 `127.0.0.1` 构建，否则手机会提示「无法核对这次请求」。这不是本次改动引入的。

### 只许好友发消息（第 3 项，方案 A，2026-12-26）

你的决定：全局只许好友发私聊消息；不再是好友后，撤回和编辑也拒绝；客户端不提供做不了的操作。

- 错误码：
  - 1302 = 被对方拉黑，提示「消息已发出，但被对方拒收了」。不明说被拉黑，免得对方知道自己被拉黑。
  - 1303 = 不是对方好友，提示「你们还不是好友，请先添加对方为好友」。
- OpenIM（security 分支）：
  - `friendVerify` 默认改为 true（`config/openim-rpc-msg.yml`、`deployments/deploy/openim-config.yml`）。
  - 发消息的单聊检查抽成 `checkPeerRelation`：先查黑名单（1302），再查好友（1303）。
  - 撤回自己的单聊消息也走这个检查（系统账号和发给自己的消息除外）。
- chat：
  - `/user/message/extras` 在单聊里写入（编辑、回应表情）前，按同样顺序检查对方黑名单（`/friend/get_specified_blacks`；OpenIM 没有 `is_black` 接口）和好友（`/friend/is_friend`），返回同样的 1302 / 1303。读取不受影响。
  - 回应表情也一起拦了：它和消息一样会送到对方那里。
- 客户端：
  - 单聊对方不是好友时，输入框换成 1303 那句提示。
  - 长按菜单不显示撤回、编辑、回复和表情回应。
  - 加回好友后，界面随好友事件自动恢复。
  - 发送或重发被拒时，消息下方的「发送失败」换成对应的 1302 / 1303 文字；只保存在内存里，重启后恢复为「发送失败」。
- 验证：
  - 本地栈接口检查 15/15 通过（`friend-check.mjs`）：
    - 陌生人发消息返回 1303；
    - 好友能发、能编辑、能撤回；
    - 删除好友后，发消息、撤回、编辑、表情回应都返回 1303，读取编辑记录正常；
    - 被拉黑后，发消息、撤回、编辑都返回 1302。
  - 小米真机：删掉 sec-a 和 sec-d 的好友关系后，聊天页显示提示、没有输入框，长按自己的消息只剩转发和收藏；加回好友后，自动出现「已添加为好友」，输入框、撤回和表情回应都恢复。
  - iPhone（Alice）和 Mac 桌面（sec-a，由小米批准登录）：删掉两人的好友关系后，两端都显示提示、没有输入框。iPhone 长按对方的消息只剩复制、转发、收藏、举报；桌面右键自己的消息只剩复制、转发、收藏。两端都没有表情回应。加回好友后，两端都自动恢复输入框、回复和表情回应，不用重进聊天。
- 注意：
  - 部署时服务端两个镜像（OpenIM、chat）和客户端要一起上线。
  - 测试服务器和正式环境用的 OpenIM 配置，如果不是仓库里的默认文件，要单独把 `friendVerify` 设成 true，或设置环境变量 `IMENV_OPENIM_RPC_MSG_FRIENDVERIFY=true`。
