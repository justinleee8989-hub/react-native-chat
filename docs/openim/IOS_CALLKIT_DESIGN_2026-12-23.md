# iOS 系统来电界面（方案 A：CallKit + VoIP 推送）设计（2026-12-23）

## 目标

iPhone 锁屏或 XIM 不在前台时，单聊来电像打电话一样：

- 锁屏：全屏来电界面，滑动接听。
- 解锁、在别的 App 里：屏幕顶部的系统来电条，带「接受」「拒绝」。
- 接听后直接进 XIM 的通话页，双方通话、加密都和现在一样。
- 对方取消、超时没接、在别的设备接听或拒接后，系统来电界面马上消失；通话记录里显示未接。

只在海外启用（见「启用条件」）。中国区继续用方案 B（通知 + 28 秒铃声 + 接听/拒接按钮），方案 B 的代码全部保留，也是 A 不可用时的兜底。

## 为什么只能这样做

- iOS 上，App 不在前台时不能自己弹出页面。锁屏全屏来电只有苹果的 CallKit 能做到。界面是系统画的，和微信、WhatsApp、Telegram 一样，不是 XIM 自己的页面。
- CallKit 要配合 PushKit（VoIP 推送）才能在 App 没运行时把它叫起来。苹果规定（iOS 13 起）：每收到一条 VoIP 推送，App 都必须马上把它报给 CallKit 显示来电；做不到时系统会杀掉 App，多次以后不再给这个 App 发 VoIP 推送。所以「来电」以外的事（比如对方取消）不能随便用 VoIP 推送发。
- 2018 年起工信部要求中国区 App 不得使用 CallKit。微信后来只对部分用户（灰度、按条件）重新打开了「语音通话用系统电话接听」。

## 启用条件（待你确认）

| 选项 | 判断方式 | 优点 | 缺点 |
|---|---|---|---|
| **1. App Store 地区（推荐）** | StoreKit 的 `Storefront.current.countryCode`，不是 `CHN` 才启用 | 和审核、上架地区一致；用户改不了手机设置来绕过 | 需要写一点原生代码读取；TestFlight 时取的是测试账号的地区 |
| 2. 手机号区号 | 账号绑定的不是 +86 才启用 | 和微信的做法接近 | 我们是邮箱注册，没有手机号 |
| 3. 设置里加开关 | 「我的 → 通知 → 来电使用系统通话界面」，海外默认开 | 用户自己可选 | 还是要按地区决定是否显示这个开关 |

推荐 1，可以再加 3 的开关（只在海外显示，默认开）。

**中国区的处理**：读到 `CHN`（或读不到）时，App 完全不碰 CallKit 和 PushKit：不注册 VoIP 推送，不创建 CallKit 对象，服务器那边也就没有这台设备的 VoIP token，只发方案 B 的通知。

**审核风险**：CallKit 的代码在安装包里，只是在中国区不启用。很多海外 App 都这么做并通过了中国区审核，但苹果没有书面保证。如果中国区审核仍然因此被拒，退路是：中国区单独打一个不含 CallKit 的包（同一套代码，构建开关去掉原生模块），工作量另算。

## 现状（读代码确认的）

| 环节 | 现状 | 位置 |
|---|---|---|
| 推送 token | 只有普通通知 token（`getDevicePushTokenAsync`），通过 OpenIM SDK `updateFcmToken` 上报；服务器按「用户 + iOS」存一个 | `push-notifications.ios.ts`、`infrastructure/openim/client.ts` |
| 来电推送 | 方案 B：chat 服务给被叫的业务通知带 offlinePushInfo，open-im-server 的 APNs 通道发普通通知；只有离线或在后台的设备会收到 | `chat/internal/api/chat/rtc_notice.go`、`open-im-server/internal/push/offlinepush/apns/push.go` |
| 后台模式 | 只有 `audio`，没有 `voip` | `ios/XIM/Info.plist`（由 app.json / 插件生成） |
| 通话声音 | App 自己开启和关闭音频会话：`prepareAudio` → `AudioSession.startAudioSession()`，`releaseAudio` → `stopAudioSession()` | `calls/platform.tsx` |
| WebRTC 与 CallKit 的配合 | LiveKit 的 WebRTC 已提供 `audioSessionDidActivate/Deactivate`，CallKit 打开、关闭音频时要调用它们 | `@livekit/react-native-webrtc/ios/RCTWebRTC/WebRTCModule+RTCAudioSession.m` |
| 现成库 | 没有装 react-native-callkeep 或 react-native-voip-push-notification | `package.json` |
| 钥匙串 | 登录信息和加密密钥是 `WHEN_UNLOCKED_THIS_DEVICE_ONLY`：**锁屏时读不到** | `storage/sealed-storage.ts`、`e2ee/key-stores.native.ts` |
| App 密码锁 | 有 App 自己的密码锁 / 面容 ID | `application/app-lock.ts`、`navigation/AppLock.tsx` |

## 方案

### 一、整体流程

```
主叫拨打
  → chat 服务：通话 ringing，通知被叫（和现在一样）
  → open-im-server APNs 通道：被叫离线或在后台时推送
       这台设备有 VoIP token → 发 VoIP 推送（方案 A）
       没有                  → 发普通通知（方案 B，现在的做法）
  → iPhone：系统叫起 XIM（原生代码，不等 JS）→ 立刻报给 CallKit → 系统来电界面
用户滑动接听
  → CallKit 通知 XIM「接听」→ JS 启动 → 等这通来电在本机列出 → calls.accept() → 进通话页
  → CallKit 打开音频会话 → 告诉 WebRTC（audioSessionDidActivate）→ 有声音
用户拒绝 → JS 发 reject（方案 B 已有的 calls.decline）
对方取消 / 超时 / 别的设备接听或拒接
  → App 已被叫起，正在运行：照常从服务器得知（通知或轮询）→ 结束 CallKit 来电
  → 万一 App 已被系统挂起：服务器补一条结束 VoIP 推送（见下文）
```

### 二、原生模块（新写，Swift，放在 `example/modules/xim-call-kit`，Expo 本地模块）

不用 react-native-callkeep：它要改 AppDelegate、维护慢，和我们的 RN 0.88 新架构的兼容性没把握；我们只需要它的一小部分，自己写更可控。

- **PushKit**：启用后注册 `PKPushRegistry`，把 VoIP token 交给 JS 上报；token 变了再报一次。
- **收到 VoIP 推送**（在原生里同步处理，JS 可能还没加载）：
  - `kind: call`：用房间号算出固定的 UUID（JS 和原生用同一个算法），`reportNewIncomingCall`：来电名字见下文，`hasVideo: false`，`supportsHolding/Grouping/DTMF: false`。同一房间重复的推送直接忽略。
  - `kind: callEnded`：这个房间的来电还在 → 按结果结束它（未接 / 别处接听 / 已拒绝）；不在 → 按苹果要求先报一个来电再马上结束（用户看不到响铃）。
  - App 在前台时收到：也必须报给 CallKit，报完马上结束（App 自己的来电页已经在显示）。
- **CallKit 回调**交给 JS：接听（`CXAnswerCallAction`）、挂断/拒绝（`CXEndCallAction`）、静音、音频会话打开/关闭（这里直接调用 WebRTC 的 `audioSessionDidActivate/Deactivate`，不经过 JS）。
- **JS 能调用的**：`isAvailable()`（地区判断）、`reportEnded(room, reason)`、`reportConnected(room)`、`reportOutgoing(...)`（不做，见「不做的事」）、读取启动时就已到达的待处理动作（冷启动时 JS 晚于回调）。
- **插件**（`plugins/withIosCallKit.cjs`）：后台模式加 `voip`；把模块链接进工程。

### 三、App（JS）

- **注册**：登录且启用 A 时，把 VoIP token 上报服务器；退出登录、或判断为中国区时删除。
- **接听**：复用方案 B 的「等这通来电在本机列出后 `calls.accept()`」，再 `reportConnected`。
- **拒绝**：复用方案 B 的 `calls.decline(room)`。
- **通话中挂断**：用户在系统界面挂断 → `calls.finish()`；在 App 里挂断或对方挂断 → `reportEnded`。
- **声音**：CallKit 的通话由系统打开和关闭音频会话，`prepareAudio/releaseAudio` 在这种通话里不再自己开关会话，只设置听筒/扬声器策略。App 内发起、接听的通话照旧。
- **静音同步**：系统界面上的静音按钮 ↔ App 的麦克风开关。
- **来电结束**：`calls` 状态里这通来电结束（取消、超时、别处接听或拒绝）时 `reportEnded`。

### 四、服务器

**open-im-server**（APNs 通道，`internal/push/offlinepush/apns`）：

- 新增 VoIP token 的存取：Redis `VOIP_TOKEN:<userID>`（和普通 token 一样有过期时间），新增接口 `/third/set_voip_token`、`/third/del_voip_token`（只能操作自己的）。
- 发 `kind: call` / `callEnded` 时：用户有 VoIP token → 发 VoIP 推送（`apns-push-type: voip`，topic 是 `<bundle id>.voip`，优先级 10，过期时间设为响铃结束时间）；没有 → 照旧发方案 B 的普通通知。同一把 .p8 密钥就能发 VoIP，不用新证书。
- VoIP token 失效（Unregistered 等）→ 删掉，之后自动回到方案 B。
- 消息推送不受影响。

**chat 服务**：方案 B 已经在响铃和响铃结束时给被叫推送，载荷不变（`ex` 里有 `kind`、`room`、`outcome`）。A 需要加的只有来电名字（见待确认 2）。

### 五、来电名字

系统来电界面要显示「谁打来的」。可选：

| 选项 | 做法 | 隐私 |
|---|---|---|
| a. 只显示「XIM 来电」 | 推送里不带身份 | 最好；但用户不知道是谁 |
| **b. App 本地查名字（推荐）** | 推送里带主叫的用户 ID；App 把好友的 ID → 昵称写进一个小文件（只在解锁过一次后可读），原生按 ID 查 | 苹果只看到用户 ID，看不到昵称 |
| c. 服务器带昵称 | 推送里直接带昵称 | 昵称经过苹果服务器 |

推荐 b：查不到（新联系人、文件读不到）时显示「XIM 来电」。

## 锁屏接听的关键问题（待你确认）

**问题**：现在登录信息和加密密钥存在钥匙串里，设成「只有解锁时可读」。锁屏滑动接听时手机没有解锁，App 读不到它们，就连不上服务器、拿不到通话密钥：会接起来但没有声音，直到用户解锁。

| 选项 | 做法 | 影响 |
|---|---|---|
| **1. 放宽到「开机解锁过一次后可读」（推荐）** | 登录信息和通话需要的密钥改成 `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` | 锁屏接听直接有声音（WhatsApp、Signal 也是这个级别）。安全性略降：手机开机并解锁过一次之后，即使锁屏，这些数据在设备内也可读；仍然不能离开这台设备 |
| 2. 不放宽 | 锁屏接听后，系统界面提示解锁，解锁后才连上 | 安全性不变；体验差，接起来先没声音 |

放宽只影响锁屏时 App 自己能不能读；不会让别人或别的 App 读到。已安装的旧版本数据要做一次迁移（重新按新级别保存），我们还没有正式发布的版本，影响只在测试设备上。

**App 密码锁**：锁屏接听后，通话照常进行；用户打开 App 时仍要先过密码锁，通话页不会绕过它。和系统电话一样，接听本身不需要 App 密码。需要你确认可以接受。

## 不做的事

- 拨出电话走 CallKit（在系统「电话」最近通话里显示、从通讯录回拨）。
- 群通话：群通话的邀请仍是群消息和普通通知。
- 视频来电在系统界面显示为视频通话：我们的通话都是先语音、再开摄像头，统一显示为语音来电。
- 安卓（另做，安卓可以直接弹出我们自己的全屏来电页）。

## 需要先验证的（开工第一步）

1. 我们的 RN 0.88 + Expo 58 下，本地 Expo 模块能在 App 冷启动、JS 未加载时处理 VoIP 推送（原生同步上报 CallKit）。
2. CallKit 打开音频会话时调用 `audioSessionDidActivate`，LiveKit 加密通话有声音，听筒/扬声器切换正常。
3. 地区判断：TestFlight 和开发包上 `Storefront.current` 的返回值；读不到时按中国区处理。
4. 钥匙串放宽后，锁屏冷启动接听能连上并解密。

## 测试清单（本地 docker + 真实 APNs，iPhone 本地包，小米主叫）

| 场景 | 期望 |
|---|---|
| 锁屏，App 被关掉，来电 | 全屏系统来电，响系统铃声 |
| 锁屏滑动接听 | 不用解锁就有声音，加密正常；解锁后进 App 是通话页（有密码锁时先过密码锁） |
| 解锁、在别的 App 里来电 | 顶部系统来电条；接受后进 XIM 通话页 |
| 拒绝 | 小米马上显示「对方已拒接」 |
| 小米响铃中取消 / 超时 | 系统来电界面马上消失，「电话」最近通话里是未接 |
| 在 Mac 上接听 / 拒接 | iPhone 系统来电界面消失 |
| App 在前台来电 | 不出现系统界面（或只闪一下），照旧是 App 的来电页 |
| 系统界面静音 / 扬声器 | 和 App 里的按钮同步 |
| 通话中切到后台、锁屏 | 通话不断（CallKit 保活） |
| 通话中来了一个普通电话 | 系统处理保持/挂断，XIM 通话按「挂断」结束 |
| 地区为中国（换中国区 Apple ID 的测试设备） | 不出现系统界面，走方案 B |
| 退出登录 | 不再收到 VoIP 推送 |
| 消息推送 | 不受影响 |

## 上线

- 服务器：open-im-server（VoIP token 接口和 VoIP 推送）、chat 服务（来电名字字段，如选 b），和方案 B 一起部署。
- App：新原生模块、后台模式 `voip`，要重新打 iOS 整包；热更新包不够。
- 苹果后台：不需要新证书（.p8 密钥对 VoIP 推送同样有效）。
- 审核说明：在审核备注里写明 CallKit 只在非中国区启用。

## 工作量

- 原生模块（PushKit + CallKit + 插件）：2–3 天。
- App JS 接入和声音处理：2 天。
- 服务器（open-im-server VoIP token 和推送，chat 来电名字）：1 天。
- 钥匙串级别调整和迁移：半天（如选 1）。
- 真机测试：2 天（含上面四项先验证）。

合计约 8–9 天。

## 待你确认

1. 启用条件：按 App Store 地区（非中国区启用），要不要再加设置开关？
2. 来电名字：选 a / b / c？（推荐 b）
3. 锁屏接听：钥匙串放宽到「开机解锁过一次后可读」，可以吗？（推荐，否则锁屏接听没声音）
4. 锁屏接听不需要过 App 密码锁（打开 App 时仍要），可以吗？

## 决定（2026-12-23）

用户：「都按推荐」。

1. 按 App Store 地区启用（不是 `CHN` 才启用，读不到按中国区）。设置开关先不做。
2. 来电名字选 b：推送带主叫用户 ID，App 把单聊的「用户 ID → 名字」存在本机，查不到显示「XIM 来电」。
3. 钥匙串放宽到「开机解锁过一次后可读」（`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`）。
4. 锁屏接听不需要过 App 密码锁，打开 App 时仍要。

## 实现（2026-12-23，未提交）

和设计相比的调整：VoIP token 不新加 OpenIM 接口，而是由 chat 服务的新接口 `/user/rtc/voip_token` 用管理员身份调 OpenIM 现有的 `/third/fcm_update_token`，存在平台号 101 下（OpenIM 这个接口只检查账号，不限平台号）。

- open-im-server `apns/push.go`：`VoIPPlatformID = 101`；`call` / `callEnded` 先查这个用户的 VoIP token，有就发 VoIP 推送（topic `<bundle>.voip`，`apns-push-type: voip`，不存储），失效（Unregistered 等）就删掉并改发方案 B 的通知。`Ex` 加 `caller`。单测 `TestCallGoesToTheVoIPTokenWhenThereIsOne`、`TestStaleVoIPTokenIsDroppedAndTheCallNotifiedInstead`。
- chat：`CallNotice.Caller`；响铃推送 `ex` 带 `caller`；`internal/api/chat/rtc_voip.go`（token 校验为 64–200 位小写十六进制，空表示删除）。
- 原生模块 `modules/xim-call-kit`（Swift，Expo 本地模块）：
  - `XimCallKitAppDelegate`：启动时若已启用就注册 PushKit。
  - `CallCenter`：VoIP 推送在原生里同步报给 CallKit；房间号 → 固定 UUID（SHA-256）；`callEnded` 结束还在响的来电，已在本机接听的不动；其他情况（未启用、App 在前台、重复、没有房间号）报一个来电并马上结束，满足 iOS 的要求；接听时先把音频设成 playAndRecord / voiceChat，CallKit 打开、关闭音频时直接通知 WebRTC（`LKRTCAudioSession.audioSessionDidActivate/Deactivate`）；JS 没监听时事件先排队。
  - `available()` 用 StoreKit 2 `Storefront.current`。
  - 系统界面上的静音按钮暂不跟随（`CXSetMutedCallAction` 返回失败），留作后续。
- 插件 `plugins/withIosCallKit.cjs`：后台模式加 `voip`。文案 `XIM_CALL_UNKNOWN_CALLER`（「XIM 来电」/ "XIM call"）。
- App：
  - `calls/system-calls.ios.ts`（`SessionGuard` 里挂载）：连上后按地区启用并上报 token，或关闭并收回旧 token；接听 → 等这通来电列出（最多 30 秒）后接听，等不到就以失败结束系统来电；拒绝 → `calls.decline`；通话中挂断 → `calls.finish`；本机通话结束或 30 秒都没列出 → 结束系统来电；App 回到前台时结束还在响的系统来电（App 自己响）；保存单聊名字。
  - `calls/accept-when-listed.ts`：方案 B 和 A 共用。
  - `store.ts` `onSigningOut`：退出登录时（会话还有效）关闭 CallKit 并收回 token，最多等 3 秒。
  - `infrastructure/storage/keychain.ts`：钥匙串级别；旧数据在解锁状态下读到时重新保存一次即改级别（expo-secure-store 锁屏时读会抛错，不会返回空，所以不会误建新密钥）。
- 读代码确认：登录信息存在 AsyncStorage（普通文件，开机解锁一次后可读），本来就不受锁屏影响；受影响的只有首页快照密钥和加密密钥库的密钥。

### 真机测试中发现并修正（2026-12-23）

OpenIM 的 `/third/fcm_update_token` 请求校验只接受平台号 1–12，也不接受空 token（`protocol third.FcmUpdateTokenReq.Check`）；删除用的 `DelUserPushToken` 只接受 1–9，也没有 HTTP 路由。所以改为 open-im-server 新增仅管理员可用的 `POST /third/voip_token {userID, token}`（`internal/api/voiptoken`），直接写或删推送缓存里平台 101 的 token；chat 服务改调它。（`internal/api` 包的测试在这台 Mac 上因依赖的 CPU 监控初始化而无法运行，所以单独成包并带测试。）

## 真机测试（2026-12-23，本地 docker + 真实 APNs，小米 bob 打 iPhone alice）

- 连接后 token 存入（`FCM_TOKEN:alice:101`）✅
- App 已杀死：系统来电横幅「XIM本地音频 · Bob」（名字来自本机缓存）✅；接听 → 打开 App 并接通，双方都发布了音频 ✅；对方挂断 → 系统通话一起结束 ✅
- App 已杀死：拒接 → 小米「对方已拒接」✅
- App 已杀死：对方响铃中取消 → 系统来电 4 秒内消失 ✅
- App 在后台：系统来电横幅 ✅；响铃中打开 App → 系统来电结束，改为 App 自己的来电页，接听正常 ✅
- App 在前台：只有 App 来电页，没有系统来电 ✅
- 未测（需要用户手动）：锁屏全屏来电和锁屏接听（runner 不能锁屏）、铃声、未接超时、Bluetooth/听筒切换、系统界面静音（已知不跟随）。

### 锁屏接听后静音按钮一直闪（2026-12-23，已修）

用户锁屏接听后发现系统通话界面的静音按钮一直闪。加文件日志复现（解锁状态从系统横幅接听同样出现）：接听后 0.9 秒起，系统以每秒约 50 次交替发来「静音 / 取消静音」（`CXSetMutedCallAction`），15 秒 760 次，一直不停。原因：LiveKit WebRTC 的音频引擎默认用 `VoiceProcessing` 静音模式，即 iOS 的语音处理输入静音；iOS 17+ 会把它和 CallKit 的静音状态同步；而我们对系统静音一律返回失败，系统就把状态弹回，引擎再设回去，无限往返。

修法：iOS 准备通话音频时把静音模式设为 `InputMixer`（`calls/platform.tsx` `prepareAudio`），App 静音只在 WebRTC 自己的输入混音里处理，不再碰系统静音。复测：接听后 0 次系统静音操作；通话接通、双方发布音频；App 内麦克风按钮静音和取消静音正常。系统界面上的静音按钮仍不跟随（点了会弹回），后续要做时在原生里接收这个操作并同步到 App。

用户锁屏实测（2026-12-23）：锁屏接听正常，静音按钮不再闪。

## 改用 LiveCommunicationKit（2026-12-23，用户：「按建议改」）

用户：微信锁屏来电只是顶部弹窗，接听/拒绝可直接点，希望锁屏和不锁屏一致。

调查：微信（8.0.56 起「语音通话用弹窗快捷接听」）和 QQ（灰度）用的是 iOS 17.4 新增的 LiveCommunicationKit（LCK），不是 CallKit。LCK 同样由 VoIP 推送唤起，锁屏时不全屏弹出，不写系统通话记录。来源为第三方报道和开发者文章（IT之家、36氪、掘金、腾讯云 TRTC 文档），没有微信官方说明。

本机 SDK（iOS 27.2）确认 API 与 CallKit 一一对应：`ConversationManager`（配置：铃声名、图标、是否进通话记录、是否支持视频）、`reportNewIncomingConversation`、`reportConversationEvent`（结束原因：failed / remoteEnded / unanswered / joinedElsewhere / declinedElsewhere）、`JoinConversationAction`（接听）、`EndConversationAction`（拒接/挂断）、`MuteConversationAction`、`didActivate/didDeactivate audioSession`。

建议：
1. iOS 17.4+ 一律用 LCK，替换原生模块里的 CallKit 部分；JS、服务器、chat 服务不变。
2. 既然微信在国内用它，取消「中国区不启用」的地区判断（`available()` 改为看系统版本），国内外一致。
3. iOS 17.4 以下继续用方案 B 的通知。
4. 顺带配上 XIM 自己的铃声（`xim_ring.caf`）和图标，不进系统通话记录（与微信一致）。
5. 系统界面的静音仍不跟随（同前），保留 `InputMixer` 静音模式。

风险：LCK 在国内上架是否另有审核要求，没有官方资料，只能参照微信、QQ 已上架的事实。工作量约 1 天（原生替换 + 真机测试）。

### 实现（2026-12-23，未提交）

- `modules/xim-call-kit/ios/CallCenter.swift`：`CXProvider` 换成 `ConversationManager`（整个类 `@available(iOS 17.4, *)`）。配置：铃声 `xim_ring.caf`、图标 `assets/xim-call-icon.png`（由 `android-icon-monochrome.png` 裁出中间区域，120px，放在 `XimCallKit.bundle`）、不进系统通话记录、不支持视频。接听 = `JoinConversationAction`，拒接/挂断 = `EndConversationAction`，静音 = `MuteConversationAction`（仍返回失败）。
- 弹窗显示的是 Handle 的 `value` 而不是 `displayName`，所以两者都填名字。
- 报来电后马上结束（不需要响的 VoIP 推送）时，会话可能还没出现在 `conversations` 里：结束改为找不到就每 0.2 秒再找，最多 10 次。之前会留下一个「XIM 来电」弹窗一直响。
- `XimCallKitModule.available()`：iOS 17.4+ 为 true，不再看 App Store 地区；podspec 去掉 CallKit/StoreKit，`LiveCommunicationKit` 弱链接。
- `push-notifications.ios.ts`：连上服务器时如果 App 在后台（被 VoIP 推送拉起后），告诉服务器「在后台」。以前只在「前台 → 后台」切换时才说，被拉起在后台的 App 会被服务器当成前台在线，下一通来电走长连接，iPhone 上什么都不显示（实测：拒接一通后紧接着的第二通没有任何提示）。
- `calls/platform.tsx` 的 `InputMixer` 静音模式保留。

### 真机测试（2026-12-23，解锁状态，小米 bob 打 iPhone alice）

- App 已杀死：顶部弹窗「Bob · XIM本地音频」，「✕ 拒绝」「✓ 接受」可直接点 ✅；接受 → 打开 App 并接通，双方发布音频，0 次系统静音操作 ✅；对方挂断 → 系统通话结束 ✅
- 拒绝 → 小米「对方已拒接」，之后的结束推送正确结束（不留弹窗）✅
- 拒绝后紧接着第二通：弹窗正常出现 ✅；对方取消 → 弹窗消失 ✅；第三通接受 → 接通 ✅
- App 在前台：只有 App 来电页，没有系统弹窗 ✅
- 待用户：锁屏效果、铃声。iPhone 上的包仍带诊断日志（`Documents/xim-callkit.log`），提交前删除。

### 默认听筒、系统静音按钮（2026-12-24，用户：「全部默认听筒」）

- 手机（iOS、Android）上的新通话默认走听筒（`server-controller.ts` 的 `speaker` 选项，由 `store.ts` 按 `platformID` 传入）；网页和桌面没有听筒，那里同一个按钮是「声音」开关，仍默认开。没有听筒的设备（平板，`call.noEarpiece`）自动改用扬声器。来电铃声不受这个设置影响（手机上照常响）。
- 真机：iPhone 从弹窗接听后「扬声器」按钮为关、走听筒；小米 `Active communication device` 为 earpiece，点「扬声器」后变为 speaker ✅
- **之前的「还是闪」找到原因了**：从弹窗接听后，系统通话条上有扬声器、静音、挂断三个按钮。点系统的**静音**按钮时，我们拒绝了静音操作（`fail()`），系统和音频引擎来回改静音状态，每秒约 50 次，直到挂断。
- 修法：接受静音操作（`fulfill()`），系统自己把 App 的麦克风输入静音（`AVAudioApplication.isInputMuted` 为 true）；同时告诉 JS（`mute` 事件 → `calls/system-microphone.ts`），通话页的麦克风按钮跟着变。反过来，在 App 通话页点麦克风，会用 `MuteConversationAction` 让系统通话条的静音按钮也跟着变（`setMuted`）。
- 真机：系统静音 → App 页显示「已静音」；App 里取消静音 → 系统通话条恢复；每次只有一次静音操作，不再闪 ✅。点系统的扬声器按钮可正常切换，没有静音操作 ✅

### 对方挂断后系统通话条消失慢（2026-12-24，已修）

- 用户：锁屏接听、挂断后，上方的通话条要过一会儿才消失，「通话结束」的通知比它快很多。
- 原因：OpenIM 的消息网关不往「在后台」的 iOS 连接推消息（`open-im-server/internal/msggateway/hub_server.go:155`，改走离线推送）。从锁屏接听时 App 在后台，服务器的「通话结束」通知收不到，只能等通话心跳（最长约 10 秒）才知道。「通话结束」的通知走 APNs，所以快。App 在前台时这个通知 0.3 秒就到。
- 修法（只改 App）：媒体房间里对方离开，或房间被服务器关掉（通话结束时服务器会关房间，对方挂断后约 0.2 秒就收到），就立刻问一次服务器（`calls.peerLeft`），下一秒再问一次（挂断可能比离开房间晚一点到服务器）。不改服务器的推送规则，也不影响其他聊天的通知。
- 真机（小米挂断，iPhone 锁屏接听在后台；冷启动和已在运行各两轮）：系统通话条在挂断后 0.2–0.3 秒消失 ✅（修之前 2.5–9 秒）。
- 测试中我加的临时日志有一处少了分号，导致 App 接听后崩溃；已删掉，不是正式代码的问题。
- 用户锁屏实测：挂断后通话条马上消失 ✅（2026-12-24）

### 收尾（2026-12-24）

- 诊断日志全部删除（原生 `trace`、模块的 `trace` 函数、JS 临时日志）。
- 干净包真机回归：冷启动接听 → 走听筒 → 对方挂断后回到消息列表 ✅；后台拒绝 → 小米「对方已拒接」✅；拒绝后再来电 → 弹窗正常，对方取消后消失 ✅；无新崩溃。
- 检查：jest 677、node 965、tsc、eslint 全部通过。

## 反方向：iPhone 打小米（2026-12-24，用户：「拨打小米也测试同样的流程」）

本地包，iPhone alice 拨打小米 bob（本地 docker）。

### 通过的

- 小米 App 在前台：来电页 + 铃声；接听后两边都走听筒；小米静音正常；iPhone 挂断后小米 0.8 秒内结束 ✅
- 小米挂断：两边马上回到聊天页，记录「音视频通话 01:59」✅
- 小米拒接（前台）：iPhone 马上显示「对方已拒接」✅
- 小米通话中回到桌面：常驻通知（id 7001）在，通话继续，iPhone 挂断后结束 ✅
- 小米 App 被杀：不响铃（安卓还没有推送，符合预期）。响铃期间打开 App，能接到这通来电；iPhone 取消后来电页关闭，显示「通话已取消」✅

### 问题 A：小米 App 在后台（按了 Home，进程还在）时来电没声音、没通知（未修）

- 现象：iPhone 拨打时，小米既不响铃也没有通知，只有打开 App 才看到来电页。
- 原因：来电铃声是 App 自己的播放器（后台被系统暂停），也没有发系统通知或全屏来电（安卓推送 / 来电通知还没做）。
- 待用户决定怎么处理。

### 问题 B：iPhone 主叫时，同一次启动的第 2 通及以后可能报「通话操作失败，请重试」（未修，已查清原因）

- 现象：对方接听后弹出「通话操作失败，请重试」，声音走扬声器而不是听筒；这通里切到扬声器正常，切回听筒报「操作失败」。第 1 通一般正常，之后多数会出（实测 5 通里 3 通出）。
- 直接报错：`setAppleAudioConfiguration` → `Error setting category … OSStatus -50`。WebRTC 的 `RTCAudioSession setConfiguration` 在 voiceChat（听筒）模式下会顺带设「首选输入声道数」。这时系统音频会话已经关闭、没有麦克风输入，这一步返回 -50。扬声器用的 videoChat 模式不做这一步，所以不报错，但会话同样是关着的。
- 根因（临时诊断包逐点记录系统会话状态得出）：
  1. 手机上主叫、被叫都放铃声（`CallOverlay.tsx` 的 `useRingtone`）。铃声用 expo-audio 播放，它会**直接**激活系统音频会话。
  2. 对方接听：铃声 `pause()` + `remove()`。expo-audio 在 **100 毫秒后**直接调用 `AVAudioSession.setActive(false)`（`expo-audio/ios/AudioModule.swift` 的 `deactivateSession`）。
  3. 同时通话页 `prepareAudio` 通过 WebRTC 激活会话（`startAudioSession`）。WebRTC 给激活做引用计数，并且**只在它认为未激活时**才真的调用系统的 `setActive(true)`。
  4. 如果 expo-audio 的关闭晚于第 3 步，系统会话被关掉，WebRTC 却仍认为已激活，之后不再重新激活：没有麦克风输入，声音退回扬声器。日志：`prep1 rtc=true inR=1` → 140 毫秒后 `conn rtc=true out=Speaker inR=0`。
  5. 第 1 通准备流程慢一些（首次取 token、加密握手），通常晚于 expo-audio 的关闭，所以躲过去了。
- 推测不是这次「默认听筒」引入的：之前默认扬声器时应该也有同样的竞争，只是 videoChat 不报错，所以没被发现（未单独验证）。
- 修法待用户确认（见下）。

### 方案调研（2026-12-24，用户：「去找下最好的解决方案是什么？」）

- 同类问题在社区有记录：LiveKit RN issue #286（expo-audio 放完声音后 LiveKit 麦克风失效，至今未关闭）。LiveKit 的人说 App 里只能有一个音频会话的管理者，给的建议是换用别的播放库，或者给 expo-audio 打补丁，关掉它对会话的管理。react-native-webrtc PR #1845 用运行时替换 `setActive` 的办法拦截外部关闭，作者自己认为是 hack，已关闭。我们用的已经是 @livekit/react-native 3.1.0 和 webrtc 150.1.1（会话由原生代码管理），不包含相关修复。
- 本项目用 expo-audio 的只有来电铃声（`useRingtone`）和消息提示音（`InAppNoticeBanner`，通话中也会播放）。expo-video 只激活会话，不会关闭。所以通话中收到消息时，提示音大概率也会把通话声音关掉（未实测）。
- 推荐：iOS 上铃声和提示音改由我们自己的原生模块（`xim-call-kit`）播放，激活和关闭都走 WebRTC 的引用计数（`LKRTCAudioSession`），App 里只剩一个会话管理者。安卓和网页继续用 expo-audio。
- 问题 A 的做法：安卓官方建议用 CallStyle 来电通知 + 全屏 intent，铃声由通知渠道播放，App 在后台也能响。进程活着时可以本地实现（项目已有 expo-notifications 和通话常驻服务）。App 被杀或被系统回收时仍需推送（国内需要厂商推送）。

### 问题 B 修复（2026-12-24，用户：「按推荐修」）

- iOS 上铃声和消息提示音改由原生播放（`modules/xim-call-kit/ios/SoundPlayer.swift`，`playSound` / `stopSound`）。每个声音从开始到结束都通过 WebRTC 的引用计数（`LKRTCAudioSession setActive`）持有会话，结束时同样归还：通话也持有会话时，会话不会被关掉。
- 没有通话或其他声音持有会话时，声音先设自己的会话类别：铃声用 soloAmbient（像系统铃声，会停掉其他 App 的声音），提示音用 ambient（和其他声音混合）。两者都遵守静音开关，和以前 expo-audio 的默认行为一致。以前铃声沿用上一通通话留下的类别，第 2 通起铃声会从听筒出（诊断日志里 `prep0 out=Receiver`），这次一并修正。
- 来电被系统打断（电话、闹钟）时放开持有，避免计数漏还。
- JS：`features/im/shared/sound.ts`（安卓、网页：expo-audio，行为不变）和 `sound.ios.ts`（原生，文件路径用 expo-asset 取，热更新的资源也能用）。没有原生播放器的旧包退回 expo-audio。`useRingtone` 和 `InAppNoticeBanner` 改用它。
- 真机（干净包）：iPhone 主叫连续 4 通都正常、没有报错；通话中开扬声器再切回听筒正常；iPhone 在前台作为被叫连续 2 通都正常。
- 小米（安卓仍用 expo-audio）：响铃时 App 的媒体音轨在播放，接听后暂停，通话走听筒；同一次启动的第 2 通铃声能重新响，主叫取消后停止 ✅
- iPhone 在消息列表时收到消息：顶部提醒正常出现。提示音是否响需要人耳确认；通话中收到消息不会再关掉通话声音（按机制推断，未实测）。
- 用户实听：铃声、提示音都正常（2026-12-24）。铃声是 App 自带的（`ringtone.wav`，系统横幅用 `xim_ring.caf`），不是手机设置的来电铃声；iPhone 不允许 App 用系统铃声。用户决定：保持现状。

### 问题 A：安卓后台来电通知（2026-12-24，用户：「现在做」，做了一半，发现前提不成立）

- 已写（未提交）：`modules/call-keep-alive` 加了来电通知（`IncomingCall.kt`：CallStyle 来电通知，带接听/拒接、全屏 intent、循环铃声，ID 7002）。`features/im/calls/system-calls.android.ts`：来电时 App 不在前台就发通知，回到前台或来电结束就撤掉；接听打开 App 并接听，拒接不打开 App 直接拒接。测试 3 个，全部检查通过。
- 真机发现：小米上 App 退到后台几秒后，进程被 MIUI 自己的冻结机制冻住（`/sys/fs/cgroup/.../cgroup.freeze = 1`；系统的 `cached_apps_freezer` 是关的，所以是 MIUI 的）。冻住的进程收不到任何网络数据，来电通知到不了 JS，所以什么都不会发生。打开 App 解冻后才看到来电。**这才是问题 A 的根本原因**（之前以为是铃声播放器被暂停）。
- 在冻结前的几秒内来电：通知正常发出，显示「Alice 邀请你进行音视频通话」。但 MIUI 默认关掉第三方 App 的悬浮通知和通知铃声，并去掉了全屏 intent（`fullscreenIntent=null`），所以只在通知栏里静静出现。这时 App 自己的铃声（expo-audio）其实在响，说明以前"后台不响"也是冻结造成的。
- 结论：只靠本地代码，App 在后台被冻结后收不到来电。可选：厂商推送（小米推送等，需要服务端和推送账号），常驻前台服务（一直显示一条"正在运行"的通知），或引导用户把省电策略设为「无限制」（是否能阻止 MIUI 冻结未验证）。待用户决定。
- 用户同意后，把小米上这个 App 的省电策略从「智能限制后台运行（推荐）」改为「无限制」（2026-12-24）。结果：
  - 退后台 95 秒、再熄屏 20 秒，进程都没被冻结（`cgroup.freeze = 0`）。
  - 熄屏时 iPhone 拨打：来电通知（ID 7002）正常发出；App 进程里有媒体音频在播放（App 自己的铃声）。屏幕没有被点亮，也没有全屏来电（MIUI 去掉了全屏 intent）。
  - 在通知栏点通知：打开 App 的来电页面，通知撤掉；点接听后接通，用听筒。iPhone 取消时通知也撤掉。
  - 通知自带的接听/拒接按钮：MIUI 通知栏里点哪里都是打开 App，没法单独点到按钮，未测。
  - 通知渠道自己的铃声是否响：渠道是「重要」且带铃声，但通知记录里 sound=null，系统里没看到铃声音频在播，可能被 MIUI 的「通知铃声/悬浮通知」开关关掉了。需要人耳确认。
- 结论：省电策略设为「无限制」能解决小米后台冻结。可以在 App 里加一个引导（首次通话或设置里提示用户去改）。
- 用户决定（2026-12-24）：「先不加」省电策略引导。

### 剩余项验证（2026-12-24，用户：「全部验证,你自动处理」）

- jest 里 `ProductChatRow.ui.test.tsx` 和 `ProductChatRow.attachment.ui.test.tsx` 加载失败（react-native-worklets `loadUnpackersWithCode`）：用 `git archive HEAD` 的原样代码跑，同样失败。是早就存在的问题，和这次改动无关。
- 小米「来电」通知渠道的默认设置：MIUI 把第三方 App 的悬浮通知、声音（无）、振动、锁屏显示全部关掉。所以默认情况下通知本身不响；后台响的是 App 自己的铃声（App 没被冻结时）。响铃时系统里只有一路音频（App 的 USAGE_MEDIA），没有叠加。
  - 风险（没有原生 Android 手机，未验证）：在不关通知声音的系统上，通知铃声和 App 铃声可能同时响。
- 通知按钮（临时打开「悬浮通知」测，测完已关回）：
  - 拒接：小米不打开 App，通知消失，iPhone 显示「对方已拒接」。✅
  - 接听：打开 App 并自动接通，走听筒，通知消失。✅
- iPhone 通话中来消息：用本地 OpenIM 管理接口让 charlie 给 alice 发两条消息。通话页上弹出横幅（同时播放提示音）；之后通话继续计时，麦克风橙点一直在，小米心跳 connected；提示音后切换扬声器开、关都正常。✅（没法在 iPhone 上录音，声音本身靠橙点、计时和扬声器切换间接确认）
- 顺带发现（现有设计，不是这次改动）：安卓通话中按返回键会直接挂断（`CallScreen/index.tsx` 的 `onRequestClose={hangUp}`）。

### 安卓返回键不再挂断（2026-12-24，用户：「优化掉」）

- 改动：通话页面（`CallScreen/index.tsx`）和响铃/呼叫页面（`CallOverlay.tsx`）的 `onRequestClose` 不再结束通话，改为 `putAwayCall()`（`calls/put-away.ts`，`BackHandler.exitApp()`；MainActivity 是任务根时会 `moveTaskToBack`），效果和按 Home 一样，通话继续。只有页面上的按钮能结束通话。通话已结束、页面在显示「连接中断」时，返回键照旧关闭页面；没有通话、只显示提示时，照旧关掉提示。只改安卓：web 和桌面版按 Esc 关闭页面仍然会挂断（有测试覆盖）。
- 真机测试中发现：响铃中途退到后台（Home 或返回键）时，App 自己的铃声被 expo-audio 暂停（它在 App 进入后台时会暂停所有播放器）。小米又默认把通知声音关成「无」，所以后台完全没声音。修复：
  - `IncomingCall.kt`：来电通知渠道改为静音（新渠道 `incoming_call_silent`，删除旧的 `incoming_call`），铃声改由原生 MediaPlayer 循环播放（USAGE_NOTIFICATION_RINGTONE）。按手机响铃模式处理：静音模式不响也不振动，振动模式只振动。最多响 60 秒，通知撤掉时铃声一起停。模块 manifest 加 VIBRATE 权限。
  - `useRingtone.ts`：安卓上只在 App 处于前台时由 App 自己响铃；在后台由通知响铃。这样也去掉了之前「原生安卓上两路铃声叠加」的风险。
- 小米真机（每一步只有一路铃声）：
  - 前台响铃（App 铃声）→ 按返回键回到桌面，改由原生铃声继续响，通知出现 → 重新打开 App，变回 App 铃声，通知消失 → 按 Home，原生铃声 → iPhone 取消，铃声和通知都没了。✅
  - 熄屏时来电：原生铃声，通知出现；打开 App 后点接听，通话接通，走听筒；挂断后没有残留的声音。✅
  - 通话中按返回键：回到桌面，通话继续（小米心跳 connected，iPhone 继续计时）；重新打开 App，回到通话页面。✅
  - 主动呼叫时按返回键：回到桌面，iPhone 仍在响铃。✅
- 发现但没改（按 Home 键时本来就这样）：主动呼叫的一方在后台时对方接听，小米这边不会接通音视频（iPhone 显示「已连接」但不计时），要重新打开 App 才接通。
- 测试：新增 `useRingtone.ui.test.ts`（2 个）；`CallScreen.ui.test.tsx` 新增安卓返回键和其他平台 Esc 两个测试，`CallOverlay.ui.test.tsx` 新增一个安卓返回键测试。jest 677 个全部通过（`ProductChatRow` 那两个文件照旧加载失败，是早就存在的问题），tsc、eslint 都干净。
- 限定到安卓后重新打包，在小米上回归：响铃时 App 在前台用 App 铃声，按返回键后改由原生铃声继续响；接通后按返回键，通话继续（connected）；挂断后没有残留的声音。✅

### 安卓呼叫方在后台时，对方接听后自动接通（2026-12-24，用户：「现在修」）

- 原因有两个：
  1. 通话页面（`CallScreen/index.tsx`）在安卓上要等 `useLightStatusBar` 的两帧 requestAnimationFrame 才挂载。App 在后台时不出帧，所以页面一直没挂载，`useCallConnection` 也就一直没开始连接。日志里接听后只有 `status: accepted, connected: false`，没有任何连接动作。
  2. 通话保活服务（`CallService`，麦克风类型的前台服务）原来要等通话页面的媒体准备好才启动。安卓不允许 App 在后台新开前台服务，所以即使连上了，后台录音也会被系统静音。
- 修复：
  - `CallScreen/index.tsx`：通话组件（`Call`）立即挂载、开始连接，只把页面（`ProductModal visible`）推迟到状态栏准备好再显示。iOS 上状态栏一开始就是准备好的，行为不变。
  - `CallOverlay.tsx`：通话一旦拨出或接听（phase 不是 incoming），就用 `useCallKeepAlive` 启动保活服务，这时 App 还在前台。
  - `CallKeepAliveModule.kt` 和 `CallService.kt`：在后台再次启动服务被拒绝时，不再把已经在运行的服务停掉（原来一失败就 `stop()` 或 `stopSelf()`），让响铃时启动的服务继续运行。
- 小米真机：
  - 小米呼叫后按 Home，iPhone 接听：小米在后台直接接通（connected），iPhone 正常计时；小米录音 `silenced:false`。重新打开 App 后通话页面显示正常（状态栏是浅色图标）；挂断后保活服务停止，没有残留的声音。✅
  - 回归：小米在前台呼叫、iPhone 接听，然后 iPhone 挂断 ✅；小米响铃中取消 ✅；iPhone 拒接 ✅。这几种情况结束后服务都停了。iPhone 呼叫、小米在前台接听再挂断 ✅；小米在后台响原生铃声，打开 App 接听再挂断 ✅。
- 测试：`CallScreen.ui.test.tsx` 新增「安卓上页面显示前就开始连接」，`CallOverlay.ui.test.tsx` 新增「拨出时启动保活，单纯来电响铃时不启动」。jest 679 个全部通过（`ProductChatRow` 那两个文件照旧加载失败，是早就存在的问题）；node 965 个通过；tsc、eslint 都干净。
- iPhone 回归（2026-12-24，用当前全部代码重新打的 iOS 包）：iPhone 呼叫、小米接听 ✅；通话中扬声器开关 ✅；通话中 iPhone 切到别的 App，通话继续（小米 connected，iPhone 计时继续）✅；小米呼叫、iPhone 在 App 内接听 ✅。中途 Mac 重启过一次：重新启动 Docker 后本地服务自动恢复；小米的 adb reverse（10001、10002、10005、10008、37880、37881）需要重新设置。
