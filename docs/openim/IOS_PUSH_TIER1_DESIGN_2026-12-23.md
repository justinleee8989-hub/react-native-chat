# iOS 离线通知（第 1 档）设计（2026-12-23，已确认）

## 目标

iPhone 上 XIM 在后台、锁屏或被系统关掉时，有新消息照样在通知栏提醒，点通知打开对应的聊天。

不做的事（留给以后）：
- 锁屏来电全屏响铃（CallKit / VoIP 推送，第 2 档）。
- 通知里显示解密后的消息内容（通知扩展，第 3 档）。
- 安卓推送。

## 现状（读代码确认的）

| 环节 | 现状 | 位置 |
|---|---|---|
| 服务器离线推送 | 已有完整流程：接收方不在线才推；群聊和单聊的免打扰都会跳过推送；推送通道可选个推、FCM、极光，**没有直连苹果（APNs）的通道**；现在 `enable` 为空，用的是什么都不做的 dummy | `open-im-server/internal/push/push_handler.go`、`internal/push/offlinepush/`、`config/openim-push.yml` |
| 什么算「在线」 | 只有 iOS 和安卓的连接算；Mac、网页在线**不会**挡住手机推送 ✅。iOS 连接标记为「后台」时也不算在线，会改走离线推送 | `internal/msggateway/hub_server.go:97,155` |
| 推送 token | 服务器按「用户 + 平台」存在 Redis；SDK 有 `updateFcmToken` 上传接口；SDK 登出时会删掉这台设备的 token | `internal/push/push.go:45`、`@openim/rn-client-sdk` `updateFcmToken` |
| 客户端前后台上报 | **只在回到前台时**调 `setAppBackgroundStatus(false)`，切到后台时从不上报 `true` | `features/im/infrastructure/openim/client.ts:288` |
| 加密消息的推送文案 | 发送时 `offlinePushInfo` 的标题和正文都写死为 `XIM` | `features/im/infrastructure/e2ee/group-keys/chat.ts:187`、`native-session.ts:29` |
| 单聊来电 | chat 服务发「业务通知」，这个通道**不触发离线推送** | `chat/internal/api/chat/rtc_notice.go`、`open-im-server/internal/api/msg.go` `SendBusinessNotification` |
| App 端 | 没有任何通知库，iOS 没有推送权限（`aps-environment`） | `example/package.json` |

## 方案

### 总体流程

1. iPhone 登录后申请通知权限，拿到苹果的设备 token，通过 SDK 的 `updateFcmToken` 上传，平台记为 iOS。
2. App 切到后台时告诉服务器「我在后台」，回到前台时说「我在前台」（后者已有）。
3. 有人发消息：服务器发现接收方的 iOS 连接不在或在后台，就走离线推送。
4. 新的 APNs 推送通道直接用 HTTP/2 调苹果的推送服务，不经过任何第三方。
5. 用户点通知，App 打开对应的聊天；回到前台时，同步一次角标。

### 一、服务器（open-im-server）

新增推送通道 `apns`，与 `getui`、`fcm`、`jpush` 并列：

- 位置：`internal/push/offlinepush/apns/push.go`，在 `offlinepusher.go` 里注册 `enable: apns`。
- 用开源 Go 库 `github.com/sideshow/apns2`，.p8 密钥认证（JWT），一把密钥长期有效，对开发和正式环境都能用。
- 配置（`openim-push.yml` 新增，密钥文件只放服务器，不进仓库）：
  ```yaml
  enable: apns
  apns:
    keyFile: apns/AuthKey_XXXX.p8   # 相对配置目录
    keyID: XXXX
    teamID: 57W2T4QX6D
    topic: com.forgelab.ximqa        # App 的 bundle ID
  ```
- 只取 iOS 平台的 token（`GetFcmToken(user, IOSPlatformID)`）。安卓还是没有推送，以后加安卓时再把多个通道组合起来。
- 推送内容：
  - **用苹果的本地化键，不发文字**：`alert: { "title-loc-key": "XIM_PUSH_TITLE", "loc-key": "XIM_PUSH_NEW_MESSAGE" }`。手机按自己的语言显示「XIM / 你有一条新消息」或英文。服务器不用知道接收方的语言，发送方写的文案也不会被用到。
  - `sound: default`，`badge` 沿用 OpenIM 现成的计数（每推一次加 1，App 回到前台时用真实未读数校正，见下）。
  - 自定义字段 `ex`：发送方填的会话 ID，点通知时用来打开聊天。
  - 不带发送人昵称和任何消息内容。苹果只能看到「什么时候、哪台设备收到一条通知」。
- 开发包和正式包对应苹果的两个推送环境，token 不通用。做法：先发正式环境，苹果回「BadDeviceToken」就改发开发环境，并把这个 token 属于哪个环境记在内存里。App 不需要额外上报。
- 苹果回「Unregistered」（App 已卸载）时，删掉这个 token。
- 并发和超时：沿用推送服务现有的 worker 数，单条请求 10 秒超时，失败只记日志，不影响消息本身。
- 改动量：新文件约 150–200 行，加单元测试（用 apns2 自带的 mock 服务器）。

**来电提醒（建议一起做，改动小）**：单聊来电现在走业务通知，没有推送。可以给 `/msg/send_business_notification` 加一个可选的 `offlinePushInfo`。有它时就打开离线推送开关，chat 服务只在「响铃」时带上它，文案为 `XIM_PUSH_INCOMING_CALL`（「你有一个来电」）。点通知打开 App，回前台时会拉一次通话列表，45 秒内还能接听。这不是锁屏全屏响铃，只是一条普通通知。

### 二、客户端（react-native-chat/example）

1. **加 `expo-notifications`**：
   - 在 `app.json` 的插件里加上它，让它写入 iOS 推送权限（`aps-environment`）。
   - 只用 `getDevicePushTokenAsync()` 拿苹果原生 token，不用 Expo 自己的推送服务。
   - 这是原生改动，要出新的 iOS 安装包。安卓不注册推送，但同一个依赖也会进安卓包，所以安卓指纹也会变；等下次出安卓安装包时一起带上即可。
2. **新增 `features/im/application/push-registration.ts`**（只在 iOS 上运行）：
   - 登录成功、进入主界面后，请求通知权限。只在第一次登录后请求一次，用户拒绝了就不再打扰；设置页可以加一个入口跳到系统设置（可选）。
   - 拿到 token 后调 `SDK.updateFcmToken(token, 过期时间)`。每次启动都上报一次，因为 token 可能会变。过期时间设为 30 天以后，每次启动都会刷新。
   - 退出登录：SDK 登出时服务器会删 token。另外在登出流程里主动调一次删除，防止离线登出时没删掉。
3. **前后台上报**：
   - 在 `client.ts` 的前台处理旁边加上：iOS 的 `AppState` 变成 `background` 时调 `setAppBackgroundStatus(true)`。
   - iOS 切后台后还有几秒可以运行，够把这条消息发出去。
   - 回到前台照旧调 `false`（已有），SDK 会补拉离线期间的消息。
4. **推送文案**：
   - `chat.ts` 里发送方填的 `XIM` 保留（服务器会用本地化键覆盖，不再显示它）。
   - `ex` 改填会话 ID。单聊的会话 ID 两边算出来是一样的，群聊就是群会话 ID。
5. **本地化文案**：
   - 写一个小配置插件，往 iOS 包里加 `Localizable.strings`（简体中文、English），包含 `XIM_PUSH_TITLE`、`XIM_PUSH_NEW_MESSAGE`、`XIM_PUSH_INCOMING_CALL`。
   - 注意：通知按 iOS 系统语言显示。用户如果在 App 里选了另一种语言，通知还是跟系统语言走。
6. **点通知打开聊天**：
   - 监听 `addNotificationResponseReceivedListener`，冷启动时用 `getLastNotificationResponseAsync`，从 `ex` 取会话 ID，打开 `/chats/<id>`。
   - 来电通知打开 App 即可，通话由现有的回前台拉通话列表接管。
7. **前台不重复提醒**：
   - App 在前台时服务器本来就不推。万一后台状态还没来得及更新就收到推送，`setNotificationHandler` 设为前台不显示，前台已经有应用内横幅。
8. **角标**：
   - 回到前台，以及总未读数变化时（做防抖），把 iOS 图标角标设成真实未读数（`setBadgeCountAsync`），同时调 `SDK.setAppBadge(未读数)` 校正服务器的计数。
   - 未读数为 0 时清掉角标和已显示的通知。

### 三、需要你做的

1. 在苹果开发者后台（Certificates, Identifiers & Profiles → Keys）新建一把勾选了 APNs 的密钥，下载 .p8，记下 Key ID。这把密钥只能下载一次。
2. 把 .p8 放到 test 服务器 open-im-server 的配置目录下，我只在配置里写路径和 Key ID，不碰密钥本身。
3. 服务器改动（open-im-server，可能还有 chat 服务的来电部分）由你部署到 test 服务器，和以前一样。
4. App ID `com.forgelab.ximqa` 需要打开 Push Notifications。我们用自动签名加 `-allowProvisioningUpdates`，构建时 Xcode 一般会自动打开；不行的话需要你在后台勾一下。

### 四、测试（真机，正式构建）

在 iPhone 上装带推送的本地正式包，nox1（小米）给 nox（iPhone）发消息：

| 场景 | 期望 |
|---|---|
| XIM 在前台 | 没有系统通知，只有应用内横幅 |
| 切到后台马上收消息 | 有通知（验证后台状态及时上报） |
| 锁屏 | 锁屏上有通知，有声音 |
| 从多任务里划掉 App | 有通知 |
| 点通知（App 已被关掉） | 冷启动后打开那个聊天 |
| 群消息、群免打扰、单聊免打扰 | 群消息有通知；免打扰的不推 |
| 角标 | 收到几条加几；打开 App 看完后归零 |
| Mac 同时在线 | iPhone 照样有通知 |
| 退出登录后再收消息 | 没有通知 |
| 断网期间 | 消息照常显示（不受影响） |
| 来电（如果一起做） | 后台收到「你有一个来电」，点开能接听 |

服务器单测：apns 通道用 mock 服务器，覆盖正常发送、开发环境重试、Unregistered 时删 token、没有 token 时跳过。客户端单测：注册流程、前后台上报、点通知跳转、角标同步。

### 五、风险和取舍

- **隐私**：通知里没有发送人和内容。苹果能看到「什么时候、哪台设备收到一条通知」，这是用苹果推送无法避免的。以后要显示「谁发来的」，可以再加一个选项。
- **一个用户两台手机**：OpenIM 的规则是，单聊里接收方只要有一台手机在线就不推。安卓手机在线时，同账号的 iPhone 收不到通知。这种情况少见，先不改。
- **指纹**：`expo-notifications` 是原生依赖，iOS 和安卓的指纹都会变。iOS 要出新安装包；安卓等下次出安装包时一起带上，在那之前给安卓 build16 打热更，要临时去掉这个依赖再算指纹。或者这次也顺便出一个安卓安装包（推荐，省得每次热更都要手动处理）。
- **工作量**：服务器 1 天，客户端 1–1.5 天，真机测试 0.5–1 天；来电提醒再加约半天。

## 待你确认

1. ~~通知里显示发送人吗？~~ **已定（2026-12-23）：不显示发送人**，只显示「XIM：你有一条新消息」。
2. ~~来电提醒这次一起做吗？~~ **已定（2026-12-23）：一起做**（`send_business_notification` 加可选 `offlinePushInfo`，chat 服务响铃时带上）。
3. ~~安卓要不要这次顺便出一个新安装包？~~ **已定（2026-12-23）：一起出**（build17）。

## 本地测试记录（2026-12-23）

iPhone 真机包还编不出来：Xcode 里没有登录开发者账号，描述文件也没有推送权限。服务器也还没部署。所以先测本地能测的部分。

**模拟器**（XIM Test 17，iOS 27.2，Release 包 build 16，账号 QA_Saved01）：用 `xcrun simctl push` 模拟苹果推送，payload 和服务器 apns 通道发的一样（loc-key、badge、`ex`）。

| 场景 | 结果 |
|---|---|
| App 在前台收到推送 | ✅ 不弹系统横幅 |
| 切到后台收到推送 | ✅ 横幅「XIM / 你有一条新消息」，图标角标 5 |
| 点通知（App 在后台） | ✅ 打开 Kson 的聊天；未读清零后，图标角标也清零 |
| 来电推送 | ✅ 「XIM / 你有一个来电」；点开回到 App 原来的页面，不跳转 |
| 点通知冷启动（App 已被关掉） | ✅ 直接打开 QA-Group6，返回能回到会话列表 |
| 系统语言为英文 | ✅ 「XIM / You have a new message」 |
| 通知权限 | ✅ 已允许（remoteNotifications Enabled） |

**小米**（本地包 push1，build16 之上）：启动、会话列表正常；在 QA-Group-2048 发消息正常（发送时 `ex` 带会话 ID）。

**发现的问题**
1. **回前台时角标不校正**：角标只在未读总数变化时才同步。推送把角标加到 6 以后，回到 App，未读数仍是 0、没有变化，图标就一直显示 6，服务器的角标计数也没被归零。实际场景：在 Mac 上看完消息，再打开 iPhone，角标还留着。修法：App 变成 active 时，也按当前未读数设一次角标，并调用 `setAppBadge`。
   - **已修（2026-12-23）**：`push-notifications.ios.ts` 抽出 `showBadge`（设图标角标、`setAppBadge`，计数为 0 时清掉通知列表）。未读数变化时调用它，AppState 变成 `active` 时也用最近的未读数调用一次。新增单测「回前台时重设角标」，`test:im-ui` 656 个全过。
   - 模拟器复测（包 push2）：后台推来电，角标变成 6；点桌面图标回到 App 后角标清零。点通知打开聊天正常；在已连接的状态下切后台、回前台，连接保持。
   - 复测时 App 一度显示「未连接」，HTTP 请求走 QUIC 超时。这是模拟器重启（切换语言）后的网络问题，重启 App 后就连上了，跟这次修改无关。

### 本地服务端到端（2026-12-23）

本地 docker 栈换成用当前源码（含未提交的推送改动）构建的 server 和 chat 镜像（`IM/local-deploy/compose.push-local.yaml`）。苹果推送服务换成本机的假 APNs：两个 APNs 域名指到宿主机，假 APNs 记下请求后，用 `simctl push` 交给模拟器。签名密钥是本地随手生成的，不是 Apple 的。模拟器 A 登录 alice（收），B 登录 bob（发），都是本地 Release 包，连 127.0.0.1。

| 场景 | 结果 |
|---|---|
| 允许通知后上报 token | ✅ Redis 有 `FCM_TOKEN:alice:1` / `bob:1`，30 天有效 |
| 后台收消息 | ✅ 走 sandbox，HTTP/2，topic、collapse-id（= clientMsgID）、JWT 的 kid/iss 都对；payload 只有 loc-key、badge、`ex`，没有发送人和正文 |
| 点通知 | ✅ 打开 Bob 的聊天 |
| 前台收消息 | ✅ 不推送 |
| 按 HOME 后 1 秒内来消息 | ✅ 推送（切后台状态及时报到服务器） |
| 角标累加 | ✅ 0→1→2；在列表页前台时，服务器角标跟着未读数 3→6 |
| 来电（B 呼叫 A，A 在后台） | ✅ `XIM_PUSH_INCOMING_CALL`，`ex` 为 `{"kind":"call"}`，sound default，没有角标。从图标回到 App 后显示来电界面，可以拒接 |
| 退出登录 | ✅ token 删除；之后再发消息，不推送，服务器角标为 0 |

**发现的问题（待统一修）**

2. **停在聊天页时收到消息，角标留 1**：在打开的聊天里收到消息，`events.ts` 的 receive 调了 `client.read(activeID)`，但 store 里这个会话的 `unreadCount` 仍是 1，要退出聊天才归零。于是 `unreadTotal` 是 1，图标角标和服务器角标都被设成 1。实测：停在 Bob 的聊天里收到一条，按 HOME，图标显示 1，可实际没有未读。下一条推送的角标也会多 1（实测见到 2，应为 1）。
   - **已修（2026-12-23，按用户选择「角标排除当前会话」）**：`store.ts` 新增 `shownConversationID()`（当前打开的会话），`push-notifications.ios.ts` 算角标时去掉它。新增单测，`test:im-ui` 657 个全过。
   - 本地服务复测（本地 Release 包 push3，alice 重置安全信息后重新登录）：停在 Bob 的聊天里收 4 条，服务器角标一直是 0；按 HOME，图标没有角标；后台再来一条，推送的角标是 1，横幅「你有一条新消息」；点图标回到聊天，角标清零。
3. **消息推送的 sound 是 "xxx"**：App 发消息时 `offlinePushInfo` 带了 `iOSPushSound: 'default'`，实际不受影响；是测试脚本用管理员接口发、没带这个字段，才用了上游默认配置 `openim-push.yml` 的 `iosPush.pushSound: xxx`。
   - **已改**：`open-im-server/config/openim-push.yml` 的 `pushSound` 改成 `default`，没带声音的消息也用系统默认声音。
   - 本地复测（重建镜像 push2）：管理员接口发一条不带声音的消息，推送里 `sound` 是 `default`。

**开发/正式环境回退、失效 token（本地，2026-12-23）**：假 APNs 按测试场景回不同的错误；不用模拟器，直接在 Redis 里给 alice 写一个假 token，看服务器发出的请求。

| 场景 | 结果 |
|---|---|
| sandbox 回 400 BadDeviceToken，正式环境接受 | ✅ 第一条先发 sandbox，被拒后改发正式环境；第二条直接发正式环境（记住了）；token 保留 |
| 两个环境都回 BadDeviceToken | ✅ 先试记住的正式环境，再试 sandbox，都被拒后删除 token；下一条不再发请求 |
| 回 410 Unregistered（App 已卸载） | ✅ 删除 token，下一条不再发请求 |
- 另：本地旧数据里 alice/bob 的 E2EE 账号密钥不全，bob 在 App 里给 alice 发消息报 20216「会话成员刚刚变化」。是本地数据问题，与推送无关，测试时改用管理员接口发。

### 苹果真实推送，iPhone 真机 + 本地服务（2026-12-23）

准备：
- 这台 Mac 的 Xcode 原来没登录开发者账号（12-07 迁移时没带过来），用户重新登录后，`-allowProvisioningUpdates` 自动给 `com.forgelab.ximqa` 开了推送，新描述文件带 `aps-environment = development`。build 16（连 test 服）已装到 iPhone。
- 新建 APNs 密钥 `XIM APNs`，Key ID `V8394JGRH3`，Team Scoped，Sandbox & Production，文件 `~/.xim-release/apns/AuthKey_V8394JGRH3.p8`（只有用户可读，不进仓库）。
- 本地服务端：`IM/local-deploy/compose.push-apple.yaml`，server `push2` 和 chat `push1` 镜像，直连苹果。
- iPhone 上另装一个单独的 App「XIM本地」（`com.forgelab.ximqa.local`，build 1，Release，连 192.168.2.238），不碰连 test 服的 XIM。登录 alice。

| 场景 | 结果 |
|---|---|
| 允许通知后上报 token | ✅ Redis 有 `FCM_TOKEN:alice:1`，64 位真设备 token，30 天有效 |
| 后台收消息 | ✅ 苹果真实推送到达，横幅「XIM / 你有一条新消息」，没有发送人和正文 |
| 点横幅 | ✅ 打开 Bob 的聊天，新消息都在 |
| 角标 | ✅ 看完退出聊天、按 HOME，服务器计数归 0；后台再来一条，图标显示 1 |
| 来电推送 | ✅ 「XIM / 你有一个来电」（用管理员接口发和 chat 服务一样的 `rtc_call` 通知） |
| 前台收消息 | ✅ 只有应用内横幅。服务器显示连接 `isBackground:false`，不推送；服务器角标跟着未读数变是 App 自己同步的 |

- 通知权限第一次没拿到 token：那时权限没开，用户在系统设置里打开后，重启 App 就上报了。
- 横幅标题是「XIM」（Localizable.strings 的 `XIM_PUSH_TITLE`），不是 App 显示名「XIM本地」。正式 App 名就是 XIM，没问题。

**真机补测（同一套环境）**

| 场景 | 结果 |
|---|---|
| App 进程被杀掉后收消息 | ✅ 有通知 |
| 点通知冷启动 | ✅ 直接打开 Bob 的聊天 |
| 单聊免打扰（App 里打开开关） | ✅ 服务器 `recvMsgOpt=2`；后台来消息不推，服务器角标不变。已关回 |
| 群消息 | ✅ 有通知，点开进群（管理员接口建的本地「推送测试群」，bob 群主、alice 成员） |
| 群免打扰 | ✅ 不推，服务器角标不变。已关回 |
| Mac 同时在线 | ✅ 脚本让 alice 以 macOS（platformID 4）连上，消息到了 Mac 连接，iPhone 照样有通知 |
| 锁屏 | ✅ 锁屏上有「XIM / 你有一条新消息」，有提示音（用户目测） |
| 退出登录 | ✅ `FCM_TOKEN:alice:1` 删除，之后来消息不推，服务器角标为 0 |

- 「杀掉」是用 devicectl 结束进程，不是从多任务划掉；对普通通知两者一样，都由系统显示。

**真实呼叫（模拟器 bob 用 App 拨打 → iPhone alice 在后台）**

| 场景 | 结果 |
|---|---|
| 来电推送 | ✅ 拨出约 1 秒后 iPhone 出现「XIM / 你有一个来电」（chat 服务自己发的 `rtc_call`，不是管理员接口） |
| 打开 App | ✅ 显示来电界面「Bob 邀请你进行音视频通话」，有拒接 / 接听 |
| 没人接 | ✅ 约 1 分钟后两边都记为未接（「未接通话」/「对方未接听」） |
| 接听 | ❌ 点接听后约 1 秒两边都提示「通话已结束」，聊天里记一条「音视频通话」。LiveKit 没有收到任何一方的连接。试了 3 次都一样 |

- 第一次接听失败的原因是本地环境：Mac 的局域网 IP 从 192.168.2.229 变成了 .238，`local-deploy/compose.calls.yaml` 的 `RTC_PUBLIC_URL` 和 `livekit.lan.yaml` 的 `node_ip` 还是 .229。已改成 .238 并重建 livekit、chat（原文件备份在 `/Volumes/E/forge/cache/tmp/*.bak229`，两个文件都不进仓库）。改完后仍然接不通，原因未查明。
- 接听失败和推送无关：推送只负责把人叫回 App，来电界面已经正常出来。
- 这次的主叫是模拟器，而 Mac mini 没有麦克风，模拟器拿不到麦克风可能就是原因之一；模拟器日志里看不到 App 的 JS 日志。要确认是不是 App 的问题，应该用两台真机（小米 ↔ iPhone）在 test 服务器上打。
- **排查（同日）：不是网络原因。**
  - iPhone 用 Safari 打开 `http://192.168.2.238:37880` 返回 OK，手机到 LiveKit 是通的；Mac 本机 curl 也通。
  - 客户端接听后的顺序是「拿通话凭证 → 启动通话加密 → 连 LiveKit」（`useCallConnection.ts`）。LiveKit 一个连接都没收到，说明在连接之前就放弃了。
  - 服务端只有在客户端主动发 end/leave 时才把已接通的通话记成 ended（断线记 disconnected），所以是某一端的客户端自己挂断的。
  - 用脚本以 bob 身份通过 `/user/rtc/call` 发起呼叫、iPhone 接听：iPhone 提示「当前无法发起通话，请先完成本设备确认后重试」（`e2ee.callUnavailable`），即「启动通话加密」这一步失败（`call.native.ts` 取会话的通话密钥）。脚本那端没有加密设备，这次的失败不能直接代表真实情况，但失败点和真实呼叫一致：都在连 LiveKit 之前。
  - 怀疑和 bob 刚重置过安全信息有关（Alice↔Bob 会话的密钥要等 bob 的新设备重新分发），没有证实。现在的包没开诊断日志（`EXPO_PUBLIC_OPENIM_ENTRY_TRACE=1` 才输出 `[CallEncryption]`），要确定是哪一步，需要打开诊断重新打包，或者换两个没重置过的账号在两台真机上测。
- **诊断包结果（同日 16:53）**：iPhone 装开了诊断日志的 XIM本地（构建 1），模拟器装诊断包登录真实 bob（已重置），bob 用 App 拨打，iPhone 从后台打开后接听。
  - iPhone（被叫）：`[CallCheck] status: accepted` 后 **7 毫秒**就出现 `[CallEncryption] {"failed":"undefined"}`，接着 `[CallEnd] reason: encryption-failed`。
  - 模拟器（主叫）：看到 accepted 后，拿通话凭证时发现通话已被对方结束，`[CallEnd] reason: token`。主叫这边是被连带结束的，不是自身出错。
  - 结论：失败在被叫的「启动通话加密」（`call.native.ts` 的 `start`），而且 7 毫秒内就失败，基本不可能是网络请求失败，更像是一进去就判定不可用（例如 `current()` 不成立而抛 `session.signInFirst`，或本机加密会话取不到）。脚本 bob（没有加密设备）那次也一模一样，所以和 bob 重置过安全信息无关。
  - 具体是哪一步还看不出：`start` 的 catch 里调用 `fail()` 时没有把错误传进去，诊断只记下 `undefined`；重新抛出的错误进了 `useTask`，页面已经关掉，也没有记录。要定位需要把错误带进诊断（`fail(error)`），再打一次包。
- **原因找到（同日 17:00）：本地 docker 环境没配审计密钥，不是 App 的问题。**
  - 临时把 `call.native.ts:178` 改成 `fail(error)` 打包（测完已改回），诊断显示 `Encryption request failed`（加密接口返回非 0）。临时把 chat 日志级别调到 6，看到被叫查询 Alice↔Bob 的会话密钥状态返回 `version:0, auditKeyVersion:0`：这个会话还没有会话密钥，要由接听方创建第一版，而创建时必须把密钥封一份给审计公钥，本地没有，`group-keys.ts` 的 `create` 直接报错。
  - 本地镜像里 `chat-rpc-chat.yml` 是 `e2eeAudit: {currentVersion: 0, keys: []}`（配置注释原文：没有审计密钥，加密会话无法创建会话密钥）。test 服务器需要确认已配置（它上面能正常通话，应该是配了）。
  - 处理（只改本地环境）：新增 `IM/local-deploy/compose.audit-local.yaml`，挂载 `data/chat-audit/chat-rpc-chat.yml`（加了一把本地随机生成的审计私钥，`data/` 已 gitignore，没有打印）。以后本地 up 命令要带上这个文件。日志级别已恢复为 3。
  - 复测：iPhone 接听后加密正常，**已经连上 LiveKit**（LiveKit 记录到 participant_joined），通话界面出来，系统弹出麦克风权限（需要用户选）。
  - 主叫模拟器这次没连上 LiveKit（15 秒后提示「无法连接通话服务」）：模拟器到 `192.168.2.238:37880` 的 TCP 连接一直卡住，而 Mac 本机 curl/nc 都通，属于模拟器网络问题，和 App 无关。要完整验证双向通话，用两台真机。
  - 顺带发现（体验问题，未改）：没有会话密钥时，被叫看到的提示是「当前无法发起通话，请先完成本设备确认后重试」，和真实原因（服务端缺审计密钥）不符；诊断里 `fail()` 不带错误，排查要重新打包。是否修改等测完统一决定。
- 准备过程：bob 在模拟器登录时要求确认新设备，用 888888 走「重置安全信息」进来的，bob 的本地加密身份已重置。

**还没测的**
- test 服务器上的真实推送（要部署 server、chat 改动，放 .p8，配置 `enable: apns`）。
- 正式环境（TestFlight / App Store 包的 token 走 production）。回退逻辑已用假 APNs 验证。
- 两个真实客户端之间的端到端加密消息和真实呼叫（这次用管理员接口发明文消息和 `rtc_call` 通知；App 自己发消息时带的推送字段，模拟器上已验证）。

### 两台真机互打（同日 17:24–17:31，本地 docker，加了审计密钥后）

- 设备：小米 729eb7b6 登录 bob（本地包 `com.anonymous.example.calllocal`，开了诊断日志），iPhone 登录 alice（XIM本地 诊断包）。
- 小米拨 iPhone：iPhone 响铃，接听后双方都显示接通并计时（00:07 / 00:08）。LiveKit 上两人都进了房间，各发布一条音频轨道。小米挂断后，iPhone 显示「通话已结束 00:26」。
- iPhone 拨小米：小米响铃，接听后双方接通，LiveKit 上两条音频轨道都已发布。iPhone 挂断后，小米也同步结束（`[CallEnd] page-cleanup`，`joined:true`）。
- 17:34 小米拨 iPhone 又打了一通，用户在两台手机旁边听了：**双向都能听到**，通话 02:24 后由小米挂断，iPhone 同步结束。
- **已复现、原因已找到（先记录，不改）**：17:42 在 iPhone 上用诊断包复现了。步骤是「静音 → 打开扬声器」，之后出现红字「操作失败，请稍后重试」。其他组合都正常：不静音时开关扬声器、静音时关扬声器、扬声器关着时取消静音。
  - 原因：静音后，react-native-webrtc 的音频会话自动配置（`AudioDeviceModuleObserver.m`，不录音时用 policy 里的 `playout`）会把 AVAudioSession 的类别切成 `Playback`（日志：`Native auto-config: setting category AVAudioSessionCategoryPlayback`）。
  - 扬声器按钮走的是 `setCallSpeaker(true)` → LiveKit `selectAudioOutput('force_speaker')` → `overrideOutputAudioPort(.speaker)`。苹果只允许在 `PlayAndRecord` 类别下调用这个接口，所以会抛错。`CallMediaControls.tsx` 里的 onSpeaker 不转换错误，最后显示的就是通用文案 `error.generic`。
  - 影响：只是这一下操作失败，扬声器按钮状态保持原样；通话和声音都不受影响。静音时，`Playback` 类别下声音本来就从扬声器出（日志里 route 一直是 Speaker）。
  - 修法待定（要问用户），可选两种：一是让音频会话在静音时也保持 `PlayAndRecord`，二是静音期间只记下扬声器偏好，取消静音后再应用。
- 中间有一次「未接来电」：原因是 iPhone 上的 XCUITest runner 卡死，没点到接听，来电超时了，不是 App 的问题。

测试过程中遇到的环境问题（都不是 App 的问题）：
- **小米开着 Clash（tun0）时连不上 Mac 局域网的 192.168.2.238**，登录会提示「无法连接服务器」。暂停 Clash 后正常。之后改用 adb reverse，App 连 127.0.0.1。
- **新设备核对失败（「无法核对这次请求，已忽略」）**：小米包的 chat 地址是 `http://192.168.2.238:10008`，模拟器包是 `http://127.0.0.1:10008`。配对二维码里带服务器地址，`parsePairingQR` 发现两边不一致，就拒绝了，这是预期的安全校验。把小米包改成 127.0.0.1 再配上 adb reverse 后，核对、输入验证码、允许登录都通过了。
- **小米截图偶尔全黑**：密码框或恢复码框弹出 MIUI 安全键盘时，系统会禁止截屏。App 本身没有设置 FLAG_SECURE。
- **误覆盖**：第一次装本地包时用的是旧 applicationId，覆盖了小米上连测试服的 `com.anonymous.example.local`（versionCode 现在是 16），里面的账号数据还在，但现在连的是本地服务。要恢复，需要打一个连测试服、versionCode ≥ 16 的包。

### 修复：静音时点扬声器报错（同日 17:45，用户选了「静音后再应用」）

- 改动：
  - `calls/platform.tsx` 的 `setCallSpeaker(enabled, recording = true)`：iOS 上不在录音时直接返回，不调用 `selectAudioOutput`。
  - `CallMediaControls.tsx`：点扬声器时传入 `room.localParticipant.isMicrophoneEnabled`；取消静音成功后，按偏好再调一次 `setCallSpeaker`。
  - `useCallConnection.ts`：接通时设置扬声器，同样传入麦克风状态。
  - `platform.web.tsx`：只改签名。
  - `platform.ui.test.ts`：新增用例，iOS 静音时不调用系统接口。
- 检查：calls 目录 jest 72/72 通过，`tsc` 通过。
- 真机验证（17:48，iPhone XIM本地 Release 包，小米拨入）：
  - 「静音 → 关扬声器 → 开扬声器 → 取消静音」全程没有报错，按钮状态正确。
  - 日志显示：取消静音后类别回到 PlayAndRecord，出口先是听筒（Receiver），随后重新应用了 force_speaker，出口回到扬声器（Speaker）。
- **另发现一个之前就有的问题（未改，待用户决定）**：iOS 上「扬声器」按钮关掉后，声音不会切到听筒。
  - 现象：不静音时开关扬声器，日志里出口一直是 Speaker，没有任何路由变化。
  - 原因：App 没有设置 LiveKit 的 iOS 音频策略，用的是默认策略 `preferSpeakerOutput`。录音时用 `playAndRecord` + `defaultToSpeaker` + `videoChat`，所以 `overrideOutputAudioPort(.none)` 回到的「默认出口」本身就是扬声器。
  - 要真正切到听筒，需要在通话中按扬声器偏好改 LiveKit 的自动音频配置（`AudioDeviceModule.setAutomaticAudioSessionConfiguration` 里 recording 的 options/mode）。改动较大，需要先问用户。

### 修复：iOS 关扬声器后声音不走听筒（同日 17:55，用户说「现在修」）

- 改动（`calls/platform.tsx`，只改 iOS 分支）：
  - `setCallSpeaker` 先调用 `setupIOSAudioManagement(enabled)`，把 LiveKit 自动音频配置的偏好改掉。之后每次开始录音（接通、取消静音）都会按这个偏好来配置。
  - 正在录音时，立即 `setAppleAudioConfiguration`：关扬声器用 `playAndRecord` + `voiceChat`，去掉 `defaultToSpeaker`；开扬声器用 `videoChat` + `defaultToSpeaker`，和 LiveKit 默认一致。然后再 `selectAudioOutput('default' / 'force_speaker')`。
  - 静音时只改偏好，不动当前会话。
  - `releaseAudio` 结束通话时调用 `setupIOSAudioManagement()`，恢复 LiveKit 默认策略。
  - 单测已更新，calls 72/72 通过，`tsc` 和 eslint 也通过。
- 真机验证（17:56，iPhone XIM本地 Release 包，小米拨入）。日志里每一步之后的出口：
  - 关扬声器 → Receiver
  - 开扬声器 → Speaker
  - 关扬声器 → Receiver
  - 静音 → Speaker（`Playback` 类别只能走扬声器，iOS 本身的限制）
  - 取消静音 → Receiver（保留了「扬声器关」）
  - 开扬声器 → Speaker
  - 全程没有报错。
- 18:00 又打了一通：静音/取消静音 5 轮，「关扬声器 → 静音 → 取消静音 → 开扬声器」3 轮，两边都正常。
- **新发现（待用户决定，未改）：小米端偶发原生闪退。**
  - 17:57:16，iPhone 静音、撤下音频轨道并重新协商时，小米 App（`calllocal`）在 FrameCryptor（通话加密的解密线程）里 SIGABRT 闪退。
  - Abort 信息：`span:521: libc++ Hardening assertion __idx < size() failed: span<T>::operator[](index): index out of range`，崩在 `libjingle_peerconnection_so.so` 里。
  - 结果：LiveKit 记录小米 `PEER_CONNECTION_DISCONNECTED`，iPhone 显示「通话中断 00:49」。
  - 之后按同样的操作重复 8 轮，都没再出现，是偶发问题。
  - 这次改动只改了 iOS 的音频会话，没动加密和发送的帧，看起来和崩溃没有直接关系，但不能完全排除。
  - 崩溃在 LiveKit 的 Android WebRTC 原生库里，App 代码接不住。可能需要升级 `@livekit/react-native-webrtc`，或者去上游查 FrameCryptor 的越界问题。

### 小米偶发闪退：原因已查明（同日 18:05）

- **崩溃位置**：小米 App 的 `FrameCryptorTransformer` 线程（通话端到端加密的解密线程）SIGABRT，报错 `span index out of range`。
  - 崩溃库是 `liblkjingle_peerconnection_so.so`，SONAME 为 `libjingle_peerconnection_so.so`，Build ID `b1e077ced988cfc9`，和 gradle 缓存里 `io.github.webrtc-sdk:android-prefixed:150.7871.04` 的 .so 一致。
  - 这个库没有调试符号，只能确认崩在 FrameCryptor 的加解密代码里。
- **原因**：LiveKit 服务器在有人静音或关闭轨道时，会向其他人插入很短的空白帧（SIF）。`FrameCryptorTransformer::decryptFrame` 旧版只拒绝空帧，收到几个字节的短帧时会从帧尾读 trailer，算出的偏移下溢、越界读取，于是崩溃。
  - 这和现场完全吻合：iPhone 一静音，小米就崩了。
  - 上游修复：livekit/libwebrtc `2a0b27762`「Drop encrypted frames that are too short to decrypt (#324)」，2026-11-02 提交。
- **影响范围**：
  - 我们用的 `@livekit/react-native-webrtc` 150.1.1 锁定 Android `android-prefixed 150.7871.04`（2026-10-23）和 iOS `LiveKitWebRTC = 150.7871.04`，两边都没有这个修复。
  - 所以**两个平台都会受影响**：对方静音时，本端可能偶发闪退，通话中断。
  - npm 上最新的 `@livekit/react-native-webrtc` 150.2.0 仍然锁定 .04，升级这个包解决不了。
- **含修复的版本**：Android 和 iOS 都有 150.7871.08 / .09 / .10（经 GitHub compare 确认 .08 的源码包含 `2a0b27762`）。iOS 在 livekit/podspecs 里也有 .08 / .09 / .10。
  - .08 还改了 iOS 音频引擎：中断事件、多 PeerConnection 静音状态汇总、引擎生命周期等。
  - .09 修了 FlexFEC 统计崩溃，加了 ICE usernameFragment。
  - .10 默认开启 DTLS 后量子密钥交换，并加了 packet trailer 绑定。
- **修法（待用户确认）**：在现有 yarn 补丁 `@livekit-react-native-webrtc-npm-150.1.1-xim-sender-init.patch` 里，同时把 `android/build.gradle` 和 podspec 的 WebRTC 版本改成含修复的版本，然后 `pod install` 并重新打原生包。
  - 这是原生库改动，**热更新包推不过去**，必须发新的安装包：Android 需要增加 versionCode，iOS 需要新的 TestFlight 包。

### 升级原生 WebRTC 到 150.7871.10（同日 18:05–18:20，用户选了 .10）

- 改动：
  - `example/.yarn/patches/@livekit-react-native-webrtc-npm-150.1.1-xim-sender-init.patch` 开头加了两段：`android/build.gradle` 改为 `io.github.webrtc-sdk:android-prefixed:150.7871.10`，podspec 改为 `LiveKitWebRTC = 150.7871.10`，两处都写了注释说明原因。
  - `yarn install`：yarn.lock 里只有这个包的 patch hash 和 checksum 变了。
  - `pod update LiveKitWebRTC`：Podfile.lock 里只有 LiveKitWebRTC 版本和两个 checksum 变了。
- 核对：
  - 小米包里的 .so 含有字符串「decryptFrame() frame too short」。
  - iPhone 包的 `LiveKitWebRTC.framework` 也含这个字符串（2 处）。
- 真机回归（本地 docker，小米 bob ↔ iPhone alice，两边都是 .10 的诊断正式包）：
  - **小米拨 iPhone**：接通，两边计时。期间：
    - iPhone 静音/取消静音 6 轮；
    - 小米静音/取消静音 4 轮；
    - iPhone 开关扬声器 3 轮，再加「静音 → 扬声器 → 取消静音 → 扬声器」；
    - 通话持续 02:37，**两边都没有崩溃**（小米 crash 缓冲区 0 条），LiveKit 没有 PEER_CONNECTION_DISCONNECTED；
    - 声音出口一直跟着按钮在 Receiver 和 Speaker 之间切换。
  - 新版本日志：iPhone 44 次 `decryptFrame() forwarding server injected frame, size 80`，也就是对方静音时 SFU 插入的空白帧，现在能识别并正常转发，不再拿去解密。
  - 加密照常工作：没有任何解密失败日志。
  - `.10` 默认开启的 DTLS 后量子密钥交换和本地 LiveKit 服务器兼容，能正常接通。
  - **iPhone 拨小米**：小米接听，两边接通；小米静音切换 3 次，没有崩溃；小米挂断后 iPhone 同步结束。
- 没覆盖到的：
  - 这次只用了本地 docker 环境，测试服务器上还没测；
  - 视频通话没测；
  - 群通话没测。
- 原生依赖变了，热更新包推不过去。要上线需要发新的安装包：Android 要增加 versionCode，iOS 要出新的 TestFlight 包。

### 本地收尾：提示语、失败日志、视频通话、群通话（同日 18:25–18:50）

用户要求：依赖测试服的事先不做，能在本地验证的都在本地处理完。

- **提示语**：用户选定了新文案。
  - `e2ee.callUnavailable` 改为「当前无法发起通话，请稍后重试」（英文为 "Calling is unavailable right now. Try again later."）。
  - 原文案「请先完成本设备确认后重试」和实际原因对不上：这个提示的 13 处用法都是密钥或发送通道出错，和设备确认无关。
- **失败日志**：`call.native.ts` 的 `start` 在 catch 里改为 `fail(error)`。诊断日志会记下具体是哪一步出错，错误信息都是固定文本，不含 ID 或密钥。
- **视频通话发现新问题（已修）**：小米在视频通话中反复开关摄像头时，有一次通话被挂断。
  - 小米日志：`[CallEncryption] {"failed":"Exception in HostFunction: RtpSender has been disposed."}`。上面刚加的失败日志直接抓到了这条。
  - **原因**：Android 的 `frameCryptorFactoryCreateFrameCryptor` 是同步方法，在 JS 线程上执行：先 `getSenders()` 找到发送端，再为它建加密器。
    - LiveKit 定期在 WebRTC 线程上调 `senderGetStats`，它也会调 `getSenders()`。
    - Android WebRTC 的 Java 层每次调 `getSenders()`，都会把上一次返回的对象 dispose 掉。
    - 两边同时发生时，刚找到的发送端就失效了，于是建加密器时抛异常，加密层判定失败并挂断通话。
    - 这是上游库本来就有的竞态，.04 和 .10 的 `RtpSender` 类里都有这条报错，和这次升级无关。
    - iOS 的发送端对象不会被这样释放，不受影响。
  - **修法**：在 `xim-sender-init.patch` 里给 `WebRTCModule.java` 加了一段，把建加密器放到 WebRTC 线程上同步执行，做法和 `peerConnectionInit` 相同。出错时返回 null，JS 那边会当作失败处理（fail closed）。
- **真机验证**（本地 docker，小米 bob ↔ iPhone alice；小米装的是含这次修复的新包）：
  - **一对一视频**：两边都能看到对方画面，加密照常。小米和 iPhone 交替开关摄像头和麦克风 10 轮，共 100 次操作，通话持续 05:54 没有中断，两边都没有崩溃，画面都能恢复。
  - **群通话**（推送测试群，2 人）：
    - 小米发起后，iPhone 在群里收到「音视频通话邀请」卡片，点「加入通话」进入；
    - 双方都能看到对方的视频；
    - 小米开关摄像头和麦克风 5 轮，iPhone 静音 6 次、开关扬声器 2 次、关摄像头 1 次，没有中断；
    - iPhone 离开后小米显示「1 人」并继续通话；iPhone 再次加入后能正常解密 Bob 的视频；
    - 双方都挂断后，邀请卡片显示「通话已结束」。
    - 小米全程 crash 缓冲区 0 条，两边都没有 CallEncryption 失败日志。
- **记录的界面问题（没改，等用户决定）**：群通话里双方都开摄像头时，两个视频画面上下排列，会把麦克风、扬声器、摄像头和挂断按钮挤出屏幕。
  - iPhone 上一个按钮都看不到，小米只露出半截；
  - 往上滑能滑到按钮，所以不至于没法操作，但人数多了会更明显。
- **iPhone 群通话测试时发现**：有视频时控制按钮会下移，脚本按原坐标点到了视频区域，所以第一轮 iPhone 的操作没有生效。后来按实际位置补测了 iPhone 那一侧。

### 群通话按钮被视频挤出屏幕：已修（同日 19:00，用户说「现在修」）

- **改动**：
  - `CallPresentation.tsx`：控制按钮（麦克风、扬声器、摄像头、挂断，以及来电的接听、拒接）移到 ScrollView 外面，固定在页面底部。上面只有名称和视频区域可以滚动。没有视频时界面和原来一样：滚动区占满上方，按钮在底部。
  - `CallScreen/index.tsx`：群通话视频的排列方式。
    - 只有一路视频时占满宽度，比例 4:3；
    - 两路及以上时两列排列，每格比例 3:4，名字显示在画面上方，画面带圆角；
    - 音频轨单独渲染：手机上不画任何东西，网页上仍然靠它播放声音。
  - `CallScreen.ui.test.tsx`：测试里的 MediaTrack 替身会显示布局名。群视频格子现在用 `layout='stage'` 填满格子，所以把期望值从 'list TR_a' 改成了 'stage TR_a'。
- **检查**：calls 目录 72 项测试全过，tsc 0 错误，eslint 没有问题，多语言硬编码检查通过。
- **真机**（小米和 iPhone 都装了重新打的本地包）：
  - 群通话只开一路视频：画面占满宽度，两边按钮都在原位；
  - 双方都开视频：两路画面左右并排，按钮完整可见。iPhone 上画面底部稍被裁掉，可以滚动查看；
  - 双方交替开关摄像头和麦克风 3 轮，没有中断，小米 crash 缓冲区 0 条；
  - 一对一视频（对方全屏、自己小窗）和来电界面跟原来一样，接听按钮位置没变。

### 代码整理 + iOS 静音时也能走听筒（同日 19:05–19:20，用户说「现在改」）

- **/simplify 整理（不改行为）**：
  - CallMediaControls 里重复的 `still()` 合并；
  - 删掉 MediaTrack 已经走不到的「列表」尺寸分支（原生端 240 高、网页端 maxHeight 280）；
  - 群视频网格的判断提成 `grid` 变量；
  - 删掉 ScrollView 已经不起作用的 `flexGrow`，过时注释和测试名一并更新；
  - 有一条建议是改用 LiveKit 的 `getDefaultAppleAudioConfigurationForMode`。这个函数在 LiveKit 里标了废弃，所以没用。
- **iOS 音频策略改动**：
  - **原来的问题**：LiveKit 默认策略在麦克风关闭时只播放（playback 类别），这个类别走不了听筒，也不能强制切换输出。所以静音时关掉扬声器，声音仍从外放出来，要等取消静音才切过去，靠 CallMediaControls 在取消静音时再设一次。
  - **现在的做法**：`platform.tsx` 的 `prepareAudio(speaker)` 在连接房间之前，用 `setupIOSAudioManagement(speaker, policy)` 装上通话自己的策略：
    - 录音、无语音处理的录音、只播放这三种状态都用 playAndRecord；
    - 听筒用 voiceChat，扬声器用 videoChat 加 defaultToSpeaker；
    - 无语音处理时用 default 模式，和 LiveKit 默认一致。
  - 音频模块每次切换采集状态都按这个策略来。`setCallSpeaker(enabled)` 只是换策略，再对当前会话设一次类别和输出。
  - `recording` 参数和取消静音时的补丁都删掉了，CallMediaControls 和 HEAD 一致。
  - `useCallConnection.ts` 改了两处：`prepareAudio(...)` 传入当前的扬声器偏好；`setCallSpeaker(preferences.speaker)`。
- **检查**：calls 目录 72 项测试全过（`platform.ui.test.ts` 的 iOS 用例改成核对整套策略），tsc 0 错误，eslint 没有问题。
- **iPhone 真机**（本地包，小米拨 iPhone 语音通话），每一步之后看 iOS 日志里的声音出口：

| 操作 | 声音出口 |
|---|---|
| 接通 | Speaker |
| 关扬声器 | Receiver |
| 静音 | Receiver（原来会变成 Speaker） |
| 静音中开扬声器 | Speaker |
| 静音中关扬声器 | Receiver（原来做不到） |
| 取消静音 | Receiver |
| 开扬声器 | Speaker |
| 静音 | Speaker |
| 取消静音 | Speaker |

  - 全程类别都是 PlayAndRecord，没有「操作失败」，也没有 CallEncryption 失败日志。
  - 挂断后状态栏的麦克风指示消失。
  - 小米上开关扬声器正常，crash 缓冲区 0 条。
- **没测到**：偏好设成听筒时，通话一接通是否就直接走听筒。现在每个通话的默认偏好都是扬声器，没法直接测。

## 本地补测：听筒开局 + 网页/桌面群通话布局（2026-12-23 19:20–19:35）

**听筒开局（iPhone 本地包，Xiaomi 接听）**：呼叫振铃时先关扬声器，再接通。iOS 日志中接通时的路由变化只有一次：类别切到 PlayAndRecord，输出从未通话时的 Speaker（空闲默认）直接变为 Receiver，之后一直是 Receiver。没有先切到外放的中间步骤。Xiaomi 无崩溃。

**网页/桌面（本地 docker 网页导出 + 无头 Chrome for Testing 假摄像头，bob；iPhone alice）**：
- 窄窗口网页（390×844）：两路摄像头左右并排，控制按钮固定在底部，正常。
- 宽窗口网页（≥900，桌面版走同一套代码，Electron 默认窗口 1200×800）：两路摄像头并排显示正常，但通话卡片固定为 360×620，大头像加按钮区占去大部分高度，**画面区只剩约 56px 高**（视频本身是 312×234，只能滚动查看）。Electron 最小窗口高 560 时卡片只有 512 高，几乎看不到画面。这是本次"按钮固定"改动带来的回退：改动前整张卡片一起滚动，画面可见，按钮需要往下滚。**待定修复方案。**
- 第一次在新浏览器配置里发起群通话时，网页端三个按钮持续禁用 60 秒以上（LiveKit 日志显示加入 63 秒后才发布音频）。重新登录后再次加入，按钮立即可用，没有复现。可能和新配置首次取设备有关，先记录。

### 修复：群通话有画面时隐藏大头像（用户选定方案，19:40）

`CallPresentation` 新增 `cameras` 属性：媒体区有摄像头画面时不显示大头像，顶部只留名字和时长（和一对一视频的 stage 一样）。`CallScreen` 在有摄像头画面时传 `cameras`。摄像头全部关闭后头像恢复。单测 73/73，tsc、eslint 通过。

复测（本地网页包 + iPhone 本地 Release 包）：
- 桌面卡片（1280×800）：单路画面 312×234 完整显示；两路左右并排完整显示；按钮可用。
- iPhone：单路画面全宽显示，两路并排，按钮固定在底部。
- 关闭摄像头后两端头像恢复。
- 限制：桌面窗口缩到最小高度 560 时，画面区约 70px，需要滚动查看（修复前几乎看不到）。

### 复查两个遗留点（19:45–19:50）

**桌面最小窗口（1200×560）**：卡片 512 高，按钮固定可点，名字和画面所在区域可视 198px、内容 387px，可以滚动查看画面。默认 1200×800 下画面完整显示。按钮始终可见，画面能滚动，不修。

**首次群通话网页按钮禁用 60 秒以上**：
- 原现场服务端日志：加入后 63 秒才收到音频发布，期间没有重连或断开。发布后按钮仍禁用 48 秒以上。代码里等待加密 worker 的步骤都有 15 秒超时，超时就结束通话。通话没结束，所以卡住的是浏览器自身的取音频设备和开始播放（`createLocalAudioTrack`、`room.startAudio()`，都没有超时）。
- 复现：全新浏览器配置下取麦克风只用 66ms；用另一个全新配置（新设备、小米核对）重新登录，首次发起群通话，0.1 秒内发布音频，按钮立即可用。共 3 次没复现。
- 判断：更像无头 Chrome 首次启动音频服务的环境问题（11 月的网页测试脚本为此加了 `--disable-features=AudioServiceSandbox`，这次的驱动没加），不是本次改动引入的，代码和 HEAD 相同。暂不修，在 test 环境用真实浏览器和桌面版再看一次。

### 代码 review 后的三处改进（20:00）

1. 当前打开的会话（`runtime.activeID`）改为带通知的属性：值变了才通知订阅者（`subscribeActive`）。store 新增 `useShownConversationID()` 钩子。角标计数把它作为依赖，打开或离开聊天时角标立即重算，不再依赖别的数据变化顺带触发。
2. `withIosPushNotifications.cjs` 引用 expo-notifications 内部构建路径：加载失败时报出明确错误；新增 `scripts/ios-push-notifications-plugin.test.cjs`（已加入 test-openim 列表）验证 iOS 授权项被加上、不生成安卓配置。升级 expo-notifications 后这个测试会第一个报错。
3. `prepareAudio` 去掉多余的 iOS 判断（`setupIOSAudioManagement` 在其他平台本来就不做任何事），和 `releaseAudio` 写法一致。

检查：Jest 164/164，node 测试 102/102，插件测试 1/1，tsc、eslint 通过。
真机（本地 Release 包）：iPhone 停在 Bob 聊天时小米发 2 条，返回列表后 Bob 无未读，底部角标 1（只剩群），桌面图标角标 1；小米进出聊天正常；小米→iPhone 语音通话接通，两边扬声器关开正常，无 CallEncryption 失败，小米崩溃 0。
