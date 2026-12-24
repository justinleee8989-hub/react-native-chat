# iOS 来电通知加强（方案 B）设计（2026-12-23）

## 目标

iPhone 上 XIM 在后台、锁屏或被系统关掉时，单聊来电不再只是一条普通通知，而是：

1. 持续响铃约 28 秒（现在是系统默认提示音，响一下就停）。
2. 「时效性通知」：专注模式下也能弹出（用户在系统设置里没关的话）。
3. 通知带「接听」「拒接」两个按钮（长按或下拉通知时出现）：
   - **接听**：打开 App，直接接通，不用再在来电页点一次。
   - **拒接**：不打开 App，在后台拒接，对方马上看到「已拒接」。
4. 对方取消、超时没接、在别的设备接听或拒接后，响铃的通知**被替换**成一条静默通知（「未接来电」等），不再继续响。

海内外都用这一套。大陆不能用 CallKit，所以这是大陆用户能拿到的最好效果；海外以后如果加 CallKit（方案 A），会在这套之上另加一层，这里的东西不用推翻。

## 不做的事

- 锁屏全屏来电界面、锁屏直接滑动接听（CallKit，方案 A）。
- 群通话：群通话的邀请是群里的一条消息，照旧走消息推送「你有一条新消息」。
- 安卓：还没有推送。

## 做不到的（iOS 限制）

- 没有 CallKit 时，App 在后台不能自己弹出接听页面。
- 「接听」「拒接」按钮不会直接露在横幅上，要长按或下拉通知才出现。
- 锁屏时点「接听」要先解锁（面容 ID）；点「拒接」也要解锁（原因见下文「拒接」）。
- 通知铃声最长 30 秒，超过系统会改放默认提示音。来电最多响 45 秒（`RingMS`），后面约 17 秒不再响，但通知还在，点开照样能接。

## 现状（读代码确认的）

| 环节 | 现状 | 位置 |
|---|---|---|
| 来电推送 | 只在单聊**开始响铃**时，给被叫发一条离线推送；`ex` 是 `{"kind":"call"}`，系统默认提示音，没有房间号 | `chat/internal/api/chat/rtc_notice.go` `ringingPush` |
| 通话结束、被接听 | 服务器会给双方发业务通知（`canceled` / `missed` / `rejected` / `ended` / `accepted`），但**不带推送** | `chat/pkg/common/rtcauthority/notice.go` `changedCalls` |
| 超时 | 响铃 45 秒，服务器整理时标为 `missed` | `rtcauthority/state.go` `RingMS`、`sweep` |
| APNs 推送 | 来电用 `XIM_PUSH_INCOMING_CALL` 文案；声音取 `offlinePushInfo.iOSPushSound`；合并 ID 用消息的 clientMsgID；没有 category、没有 interruption-level | `open-im-server/internal/push/offlinepush/apns/push.go` |
| apns2 库 | 已支持 `Category()`、`InterruptionLevel()` | `sideshow/apns2@v0.25.0/payload/builder.go` |
| App 收到来电后 | 打开 App 时拉一次通话列表，正在响的来电成为 `calls.snapshot().active`（`phase: 'incoming'`），来电页自己出现；有 `calls.accept()`；拒接走 `finish()` | `calls/server-controller.ts` |
| App 铃声 | App 内来电铃声 `calls/ringtone.wav`，2 秒，循环播放 | `calls/useRingtone.ts` |
| 前台时的通知 | App 在前台时不显示任何通知（App 自己显示来电页） | `application/push-notifications.ios.ts` |
| 钥匙串 | 会话和密钥存成 `WHEN_UNLOCKED_THIS_DEVICE_ONLY`：锁着屏读不到 | `storage/sealed-storage.ts`、`e2ee/key-stores.native.ts` |

## 方案

### 一、推送内容（服务器和 App 之间的约定）

| 推送 | `ex` | 文案 key | 声音 | 级别 | 合并 ID | 按钮 |
|---|---|---|---|---|---|---|
| 来电 | `{"kind":"call","room":"<房间号>"}` | `XIM_PUSH_INCOMING_CALL`「你有一个来电」 | `xim_ring.caf`（约 28 秒） | `time-sensitive` | `call:<房间号>` | category `XIM_CALL` |
| 未接（对方取消、超时） | `{"kind":"callEnded","room":"…","outcome":"missed"}` | `XIM_PUSH_MISSED_CALL`「未接来电」 | 无 | `passive` | 同上 | 无 |
| 在其他设备接听 | `…"outcome":"answered"` | `XIM_PUSH_CALL_ANSWERED`「来电已在其他设备接听」 | 无 | `passive` | 同上 | 无 |
| 在其他设备拒接 | `…"outcome":"declined"` | `XIM_PUSH_CALL_DECLINED`「来电已拒接」 | 无 | `passive` | 同上 | 无 |

- **合并 ID 相同**，后一条会替换前一条：通知栏里只留一条，响铃的那条变成静默的结束通知。`passive` 不亮屏、不出声，只是安静地换掉。
- 房间号是随机 ID，不含主叫是谁、也不含任何内容，和现在一样不泄露加密信息。加它是为了让「接听」「拒接」准确对应到这一通电话。
- 结束、接听的推送都**不加角标**。

### 二、服务器（open-im-server，APNs 通道）

`internal/push/offlinepush/apns/push.go`：

- `Ex` 新增 `Room`、`Outcome` 字段，`Kind` 新增 `callEnded`。
- `kind == call`：加 `Category("XIM_CALL")`、`InterruptionLevel(time-sensitive)`，声音照旧取 `iOSPushSound`（chat 服务会填 `xim_ring.caf`）。
- `kind == callEnded`：文案按 `outcome` 选 key；不设声音；`InterruptionLevel(passive)`；不加角标。
- 有 `Room` 时合并 ID 用 `call:<room>`（不超过 64 字节），不再用消息 ID。
- 单测补上这几种情况的推送内容。

### 三、chat 服务（来电通知）

`internal/api/chat/rtc_notice.go`、`pkg/common/rtcauthority/notice.go`：

- `CallNotice` 加 `Callee`（不出现在 JSON 里），单聊通知填上。
- 响铃推送的 `ex` 带上房间号，声音改为 `xim_ring.caf`。
- 单聊通话从「响铃」变为结束或已接听时，**只给被叫**的那条业务通知加推送：
  - `canceled`、`missed` → `outcome: missed`
  - `accepted` → `outcome: answered`
  - `rejected` → `outcome: declined`
- 仍然只有离线或在后台的 iPhone 会收到推送；在前台的设备由 App 自己处理，和现在一样。
- 单测补上：每种结束状态只给被叫加推送，主叫没有；群通话不加。

### 四、App（iOS）

**原生配置**（`plugins/withIosPushNotifications.cjs`，需要重新打整包）：

- 铃声文件：把现有的 2 秒 `ringtone.wav` 循环成约 28 秒，转成 `xim_ring.caf` 放进仓库，用 expo-notifications 插件的 `sounds` 选项打进 App。
- 加时效性通知授权项 `com.apple.developer.usernotifications.time-sensitive`。App ID 要开同名能力，自动签名会处理；上架前在开发者后台确认一次。
- `Localizable.strings`（中英文）新增 `XIM_PUSH_MISSED_CALL`、`XIM_PUSH_CALL_ANSWERED`、`XIM_PUSH_CALL_DECLINED`。

**通知按钮**（`application/push-notifications.ios.ts`）：

- 启动时用 `setNotificationCategoryAsync('XIM_CALL', …)` 注册两个按钮，文字用 App 当前语言（`call.accept`「接听」、`call.decline`「拒接」）。切换语言后重新注册。
  - 接听：打开 App（`opensAppToForeground: true`）。
  - 拒接：不打开 App，标成危险操作（红字），并要求解锁（`isAuthenticationRequired: true`），因为会话存在锁屏读不到的钥匙串里。

**处理点击**：

- `push-notice.ts` 解析来电推送的 `room`。
- **点通知本身**：照旧，打开 App，来电页自己出现。
- **接听**：打开 App 后等通话列表拉到这个房间的来电（最多约 10 秒），然后调 `calls.accept()`，直接进通话页。到时还没出现，或者已经结束，提示「通话已结束」。
- **拒接**：在后台直接向服务器拒接这个房间，不等通话列表。server-controller 新增 `decline(room)`，只发一次 `reject` 请求。然后清掉这条通知。
- **回到前台**：清掉所有来电类通知。从桌面图标回来时，那条通知还在响，要让它停下。

### 五、文案

| key | 中文 | 英文 |
|---|---|---|
| `XIM_PUSH_INCOMING_CALL` | 你有一个来电（已有） | You have an incoming call（已有） |
| `XIM_PUSH_MISSED_CALL` | 未接来电 | Missed call |
| `XIM_PUSH_CALL_ANSWERED` | 来电已在其他设备接听 | Call answered on another device |
| `XIM_PUSH_CALL_DECLINED` | 来电已拒接 | Call declined |
| 按钮 | 接听 / 拒接（已有 `call.accept` / `call.decline`） | Accept / Decline |

## 需要先验证的（开工第一步，在真机上做个小实验）

1. **替换通知能否让铃声停下**：同一个合并 ID 的静默通知替换正在响的那条，声音会不会停。
   - 如果不停，改成：铃声缩短到约 10 秒，服务器在还在响的时候每 10 秒补发一次（chat 服务加一个定时器）。这样改动会大一些，到时再跟你确认。
2. **后台拒接能否送达**：App 被系统关掉时点「拒接」，iOS 在后台启动 App 处理按钮。要确认 JS 能起来、能在几秒内读到会话并发出请求。
   - 如果不行，拒接也改成打开 App 再拒接（保证一定送达）。
3. **时效性通知**：新授权项在自动签名、TestFlight 包上都能正常生效。

## 测试清单（本地 docker 服务器 + 真实 APNs + iPhone 本地包，小米做主叫）

| 场景 | 期望 |
|---|---|
| App 在后台，小米拨打 | 通知出现，持续响铃约 28 秒 |
| App 被关掉，小米拨打 | 同上 |
| 锁屏 | 通知亮屏响铃；长按出按钮；点接听要解锁 |
| 专注模式（允许时效性通知） | 照样弹出 |
| 点通知本身 | 打开 App，显示来电页 |
| 点「接听」 | 打开 App 直接接通，双方通话正常、加密正常 |
| 点「拒接」（后台、被关掉两种） | App 不打开，小米马上显示「已拒接」 |
| 小米在响铃中取消 | iPhone 铃声停，通知变成「未接来电」 |
| 超时没接 | 同上 |
| 在 Mac 上接听 / 拒接 | iPhone 通知变成「来电已在其他设备接听」/「来电已拒接」，不响 |
| 响铃中从桌面图标打开 App | 铃声停，显示来电页 |
| App 在前台 | 不出现通知，照旧直接显示来电页 |
| 消息推送 | 不受影响，照旧「你有一条新消息」、角标正确 |
| 中英文 | 文案、按钮跟着手机语言 |

## 上线

- 服务器：open-im-server（APNs 通道）、chat 服务一起部署到 test 服务器，和第 1 档的推送改动一起。
- App：改了原生配置（铃声文件、授权项、通知文字），要重新打 iOS 整包，热更新包不够。
- 旧版本 App 收到新推送：没有 `XIM_CALL` 按钮就不显示按钮；没有铃声文件时系统会放默认提示音；新文案 key 找不到时会直接显示 key。所以服务器要等新版 App 发出后再部署，或者确认测试设备都已更新。目前还没有正式发布的版本，影响只在测试设备上。

## 工作量

- 服务器（APNs 通道）半天，chat 服务半天。
- App 一天。
- 真机测试一天（含上面三项先验证的实验）。

## 决定（2026-12-23）

用户说「先推送然后再做B方案」，三个待确认项按文档建议做：铃声用 App 现有来电铃声循环成 28 秒；推送带房间号；结束文案按上表。

## 实现（2026-12-23，未提交）

- open-im-server `internal/push/offlinepush/apns/push.go`：`Ex` 加 `room`、`outcome`；`call` 加 category `XIM_CALL`、`time-sensitive`；`callEnded` 按结果选文案、`passive`、无声音无角标；两者合并 ID 都是 `call:<room>`。单测 `TestCallRingsThroughAFocusWithItsActions`、`TestCallEndedReplacesTheRingingSilently`。
- chat `rtcauthority/notice.go`：`CallNotice` 加 `Callee`、`Rang`（之前是否在响，不进 JSON）。`internal/api/chat/rtc_notice.go`：`callPush` 只给被叫：响铃推 `{"kind":"call","room"}` + `xim_ring.caf`；从响铃变为别的状态时推 `callEnded`（`accepted`→answered，`rejected`→declined，其他→missed）。接通后再挂断不推。
- App：
  - `plugins/withIosPushNotifications.cjs`：`sounds: [assets/sounds/xim_ring.caf]`（28 秒，ima4）、时效性授权项。
  - `locales/*.json`：三条新文案。
  - `push-notice.ts`：`notifiedCall`。
  - `push-notifications.ios.ts`：注册 `XIM_CALL` 两个按钮（跟随 App 语言）；拒接 → `calls.decline(room)` 并清掉这条通知；接听 → 等这通来电出现在本机（最多 15 秒）后 `calls.accept()`；回到前台清掉来电类通知。
  - `server-controller.ts`：`decline(room)`：本机已显示这通来电时按来电页的拒接走；还没列出时直接发一次 `reject`（服务器会记录并通知主叫），失败时不再忽略这通来电。
- 读代码确认：expo-notifications 58 把按钮点击交给 JS 后立刻调用系统的 completionHandler；后台启动时登录态最晚 5 秒（`SDK_LOGIN_SLOW`）才可用。后台拒接能否送达要真机确认。

## 真机测试（2026-12-23 20:38–20:45，本地 docker + 真实 APNs）

环境：server `push3`、chat `push2` 镜像（当前源码）；iPhone 15 装 XIM本地 Release（prebuild + pod install 后重编，登录 alice）；小米 bob 拨打。

| 场景 | 结果 |
|---|---|
| App 在后台，来电 | ✅ 横幅标「即时通知」，「XIM / 你有一个来电」 |
| 长按横幅 | ✅ 出现「接听」「拒接」，拒接是红字 |
| 后台点「拒接」 | ✅ App 没打开，小米马上显示「对方已拒接」 |
| App 被关掉后点「拒接」 | ✅ iOS 在后台拉起 App，3 秒内小米显示「对方已拒接」。后台拒接不需要退路 |
| 后台点「接听」 | ✅ 打开 App 直接进通话页，2 秒内计时开始（第一次试时 App 没打开，没截到点之前的画面，推测是点的时机不对；之后两次都正常） |
| App 被关掉后点「接听」 | ✅ 冷启动后直接接通，8 秒内开始计时 |
| 超时没接 | 小米显示「对方未接听」；iPhone 上的替换通知没能查看（测试工具打不开通知中心） |

还要用户在手机上看或听的：铃声是否响满约 28 秒、对方取消或超时后铃声是否停止、通知是否变成「未接来电」、锁屏、专注模式、从桌面图标打开时铃声是否停止、英文。
