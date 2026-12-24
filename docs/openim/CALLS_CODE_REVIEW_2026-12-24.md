# 通话与推送改动：代码风格和架构审查（2026-12-24）

范围：react-native-chat、chat、open-im-server 里尚未提交的改动（iOS LiveCommunicationKit 来电、VoIP 推送、原生铃声和提示音、安卓后台来电通知、返回键、呼叫方在后台接通）。分 4 块审查：iOS、安卓和通话界面、共用 JS、Go 后端。`config.ts` 和 relay 那段是本地专用、不提交的改动，没有审查；已确认没有其他代码依赖它们，但这两处必须一起排除，只排除一处会编译不过。

## 一、建议先改（影响行为或容易出错）

1. **通话保活服务有两个控制方**：`CallOverlay.tsx:95` 和 `CallScreen/index.tsx:164` 各自调用 `useCallKeepAlive`。通知标题和麦克风/摄像头状态来自两处，可能来回跳；通话页卸载时会把服务停掉，响铃页这边却不会重新启动。建议只留一个控制方（按 store 里的通话状态），通话页只负责同步媒体变化。`useCallKeepAlive.ts:18-22` 的说明也过时了。
2. **安卓来电按钮的监听是一个全局变量**：`IncomingCall.listener` 在模块创建时赋值、销毁时清空（`CallKeepAliveModule.kt:22-24, 81`）。JS 重载时，如果新模块先创建、旧模块后销毁，新的监听会被清掉，通知上的接听/拒接就传不到 JS。建议销毁时只清自己设的那个，或者改由 `add()` 自己通知。
3. **登出时总会等待撤销 VoIP token，最长 3 秒**：`store.ts:821-824`。被踢下线或登录过期时 token 已经失效，撤销不可能成功，只会让登出慢下来；计时器也没有清除。建议这两种情况跳过等待，并清掉计时器。
4. **`logout` 的文档注释挂错了位置**：新加的 `signingOut` 代码插在 `logout` 的注释和函数之间（`store.ts:790-811`），注释现在挂在常量上，`logout` 没有说明了。把新代码块移到注释上方即可。
5. **`decline` 没有按其他操作的写法处理账号切换**：`server-controller.ts:493-511`。出错回滚时没有检查 `epoch`，切换账号后可能误删新账号的状态。建议按 `join` 的写法加上检查。
6. **安卓上「App 是否在前台」有两种判断**：`useRingtone.ts:39` 只把 'background' 算作在后台，`system-calls.android.ts:39` 则是只要不是 'active' 就算。处于 'inactive' 时两边会同时响。建议共用一个判断（可以做成 shared 里的一个 hook）。

## 二、架构整理（不影响现在的功能，代码更清楚）

7. **open-im-server 的 API 网关直接读写 Redis**：`router.go:69-73, 244-245` 和 `voiptoken/`。网关原本只把请求转给 RPC 服务；同类的 `/third/fcm_update_token` 就是经 third RPC 写入的。建议把 VoIP token 也放到 third RPC 里，或者扩展 `fcm_update_token` 支持 VoIP 平台。另外 `voiptoken` 只是为了取 `VoIPPlatformID = 101` 就引用了 apns 推送包，建议把这个常量移到 `pkg/common`。
8. **播放提示音的代码放在通话模块里**：`SoundPlayer` 在 `xim-call-kit` 模块中，所以 shared 层的 `sound.ios.ts` 要依赖通话模块。另外模块名、`withIosCallKit`、package.json 的描述写的都是 CallKit，实际用的是 LiveCommunicationKit。建议把播放器拆成单独的模块，并统一名称。同理，`sound-sources.ts` 引用了 `calls/` 和 `navigation/` 目录下的 wav 文件，建议移到 `assets/sounds/`。
9. **兼容旧版本的代码用不上**（App 还没有发布过版本）：
   - `sound.ios.ts` 里「没有原生播放器时用 expo-audio」的退路和对应测试；
   - `IncomingCall.kt` 里删除旧通知渠道 `OLD_CHANNEL_ID` 的代码，而且每次响铃都重新创建渠道；
   - `call-keep-alive/index.ts` 里把新函数声明成可选的（因此 `system-calls.android.ts` 里多了重新绑定的写法）。
   - `sealed-storage.ts` 和 `key-stores.native.ts` 里的 keychain 迁移只对测试机有用。
   建议删掉，或注明「测试机迁移完后删除」。
10. **重复代码**：
   - keychain 取密钥（没有就生成）的逻辑在 `sealed-storage.ts` 和 `key-stores.native.ts` 里几乎一样，建议在 `keychain.ts` 里提供一个 `deviceKey(name)`。
   - `voip-api.ts` 是第三份几乎相同的「带 token 的 chat 请求」样板代码（另两份是 `authority-api.ts` 和 `token-api.ts`），建议在 `chat-post.ts` 里加一个公用函数。
   - 来电人显示名在 `system-calls.android.ts`、`system-calls.ios.ts` 和 `CallOverlay.tsx` 里各算一遍，建议提一个公用函数。
   - 三处调用 `acceptWhenListed` 各写各的等待时间（30 秒、30 秒、15 秒），建议给它一个默认值并写明原因。
   - `server-controller.ts` 里「马上问一次服务器」的写法重复了四五次（这次新增的 `peerLeft` 又多一处），建议提成一个私有函数。
   - chat 里 `rtcIMURL`、`imURL`、`extrasIMURL` 是同一个地址，只留一个即可。token 格式校验在 chat 和 open-im-server 两边各写了一份，建议只在一边校验。
   - apns 的 `push.go` 里「是否是通话推送」的判断写了两遍，`pushVoIP` 还把 `Ex` 重新解析了一次。
11. **安卓平台判断散落在共用组件里**：`CallOverlay`、`CallScreen`、`useRingtone` 里有多处 `Platform.OS === 'android'`。建议改成平台文件，例如 `put-away.android.ts`、`useRingtone.android.ts`。
12. **iOS 音频会话在三个地方设置**：`CallCenter.swift`、`SoundPlayer.swift` 和 JS 端的 WebRTC 各自设置。建议在原生端合成一个小工具。另外两个原生单例的线程安全靠「调用方刚好在主线程」来保证，建议标成 `@MainActor`，让编译器检查。
13. **`system-calls.ios.ts:77-85` 每 500 毫秒轮询一次是否已登录**：建议改成在 session 变化时触发。
14. **通话页默认是否开扬声器在三处各写一遍**：`store.ts:205-207` 按平台编号（1、2 这样的数字）决定默认是否开扬声器。建议放进 `calls/platform.tsx` 和 `platform.web.tsx`，`useCallConnection.ts` 里写死的两处也改为引用同一个常量。

## 三、命名和风格小问题

- iOS 事件里的 `'end'`（用户在系统界面挂断）和 `'ended'`（服务器说已结束）只差一个字母，建议改成 `'hangUp'` 和 `'endedRemotely'` 这样的名字。
- 同一个东西有时叫 call banner，有时叫 call screen，建议统一叫 banner。
- 通话页的属性传进去叫 `shown`、进组件后改名叫 `pageShown`，建议直接叫 `visible`。`CallScreen/index.tsx` 已有 299 行，下次再加东西就该拆成文件夹。
- `CallMediaControls.tsx:42` 的 `toggle(source, enabled?, fromSystem)` 用位置参数表达三种用法，注释也不好懂，建议拆成两个函数。
- `IncomingCall.kt` 里「加入操作 + 通知监听」写了两遍，建议合成 `act(type, room)`；`opened` 的注释读起来像在描述返回值，建议改写。
- 测试：
  - `server-controller.test.mjs` 新测试的缩进和文件其他部分不一致；同一个等待写法重复了四次，应改用已有的 `flush()`。
  - `ios-push-notifications-plugin.test.cjs` 的测试名说检查了铃声时长，实际只检查了文件头；`withIosCallKit` 的测试应单独成一个文件。
  - Go 端新测试只覆盖了辅助函数，没有覆盖 HTTP 处理函数。
- 格式：
  - `push-notifications.ios.ts:64` 一行写了两条语句。
  - `sealed-storage.ts:11` 有一行注释过长。
  - `system-calls.ui.test.ts:34, 45` 有行尾空格。
  - `res/raw/xim_call_ring.wav` 是 `calls/ringtone.wav` 的拷贝，建议注明，以免两份不一致。
- Go 端：
  - `voipTokenLifetime` 写死为 30 天，建议放进配置。
  - `Expiration: time.Unix(1, 0)` 的含义不直观，建议起个名字并加注释。
  - `voiptoken.New` 返回值类型，但方法定义在指针上，建议改为返回指针。
  - 参数错误的包装写法和周围代码不一致。
  - 路由行尾的注释只是在描述代码在做什么，没有说明原因。

## 已核对、没有问题

- VoIP 推送的「通话结束」也会上报给系统：App 收到后先报一个来电，再立刻结束（`CallCenter.swift:142-153, 178`），符合 iOS 的要求。
- 新增的 i18n 词条在中英文里都有，并且都被用到了。
- 注释大多在解释「为什么」，平台文件分工清楚，新文件都远低于 300 行，新测试测的是行为。

## 修改记录（用户 12-24「全部都改」）

前端和原生（react-native-chat）：
- 保活服务只由 `CallOverlay` 控制（通话页只会为 store 里的通话打开，它的麦克风/摄像头切换已经写回 store），`CallScreen` 不再调用 `useCallKeepAlive`；说明已更新。
- `IncomingCall.listener` 只由设置它的模块清除；「加入操作 + 通知监听」合成 `IncomingCall.act`；渠道创建提到 `ensureChannel`，去掉删除旧渠道的代码（渠道 ID 保留 `incoming_call_silent`：测试机上还留着有声音的旧渠道 `incoming_call`，复用会响两遍）；铃声文件注明是 `assets/sounds/ringtone.wav` 的拷贝。
- `logout`：注释挂回函数；登录失效（`keepEncryptionDevice`）时不再等撤销 VoIP token；计时器会清除。
- `decline` 回滚前检查 `epoch`；`server-controller` 新增 `askNow()`，`notified`、`peerLeft` 共用。
- 「App 是否在前台」统一为 `shared/useAppActive.ts`（只有 'active' 算在前台）；安卓铃声拆成 `useRingtone.android.ts`，返回键拆成 `put-away.android.ts`（其他平台 `putAwayCall` 为 undefined）。
- 默认是否开扬声器：`calls/default-media.ts` / `.web.ts`，`store.ts` 和 `useCallConnection.ts` 共用。
- 提示音播放器拆到新模块 `modules/xim-sound`（`SoundPlayer` + `CallAudioSession`，后者包住 WebRTC 的音频会话，`CallCenter` 接听时也用它）；`sound.ios.ts` 去掉 expo-audio 退路；wav 移到 `assets/sounds/`。
- iOS 事件 `end`→`hangUp`、`ended`→`endedRemotely`；统一叫 call banner；`setNames` 也在主线程；`end()` 重试改用 `Task.sleep`。两个原生单例没有标 `@MainActor`：Swift 5 模式下要在每个委托方法和模块函数里加 `assumeIsolated` 包装，改动面大，改为注释写明「只在主线程」并在 `CallAudioSession` 里加 `dispatchPrecondition`。
- `system-calls.ios.ts` 不再每 500 毫秒轮询，登录后立即处理等待的事件；2 秒检查保留（用于「一直没列出」的超时）。
- 去重：`calls/rtc-post.ts`（三个 `/user/rtc/*` 请求共用）、`calls/caller-names.ts`（两个 system-calls 共用）、`keychain.ts` 的 `deviceKey()`（两个密钥存储共用；迁移函数注明测试机迁完后删除）、`acceptWhenListed` 默认等待 30 秒（推送通知那处从 15 秒改为 30 秒）。
- `notifiedCall` 没有 room 时返回 undefined；`CALL_CATEGORY` 注明要和服务端一致；`toggle` 拆成 `switchMedia`；通话页属性改名 `visible`。
- 测试：缩进和 `flush()`；铃声时长真实读取 CAF 断言 ≤30 秒；`withIosCallKit` 测试单独成文件。

后端（chat、open-im-server）：
- 第 7 条只做了一部分：没有改走 third RPC。协议里 `FcmUpdateTokenReq` 只接受平台 1–12 且 token 不能为空，删除接口只接受 1–9，网关和 RPC 两边都会校验，要支持 101 就得改 protocol 模块并重新生成。所以保留单独的 `/third/voip_token`，但存储改走现有的 third 缓存层（`SetFcmToken`/`DelFcmToken`，key 仍是 `FCM_TOKEN:<user>:101`）；Redis 客户端从 `newGinRouter` 移到 `init.go` 的 `Start` 里只建一次。`VoIPPlatformID` 移到 `cachekey/third.go`。
- 校验只在 open-im-server 一处（`SetReq.Check()`），chat 原样转发；token 有效期按 FCM 的做法由请求带 `expireTime`（chat 传 30 天）。
- chat 去掉 `rtcIMURL`，改用 `o.imURL`；路由行尾注释删除；`callPushEx` 注明对应 `apns.Ex`。
- apns：`Ex.isCall()`；`pushVoIP` 复用已解析的 `ex`；过期 token 改用哨兵错误 `errStaleToken`，`send`/`sendTo` 合并；`deliverOnce` 具名；注明 callEnded 也走 VoIP 并由 app 报告后立即结束；服务端 `Ex` 去掉没用到的 `Caller`（它只是原样透传给 app）。
- 两边都新增了 HTTP handler 测试；build、vet、test 都通过。本地 docker 已换成 push6/push5 镜像，冒烟测试通过：写入和删除 token、无效 token 返回 1001。

未改：`CallOverlay` 的来电人显示名仍自己算（它同时要头像和「群通话」兜底，和 system-calls 的用法不同）。

## 修改后的检查和真机回归（12-24）

检查：tsc 无错误；根目录 eslint（src + example）0 错误 0 警告；jest 676 个通过，只有 ProductChatRow 两个套件加载失败（改动前就有）；node 测试 965 个全部通过；Go 两个仓库的 build、vet、test 都通过。

本地包：iOS 重新 prebuild + pod install（新增 XimSound 模块）后打 Release 包装到 iPhone；安卓 Release（versionCode 16）覆盖安装到小米。

真机（iPhone alice ↔ 小米 bob，本地 docker push6/push5）：
- A：iPhone 在后台，小米来电 → VoIP 横幅响（token 经新路径写入 `FCM_TOKEN:alice:101`，有效期 30 天）→ 横幅接受后接通；小米保活服务在、麦克风没有静音；小米按返回键后通话继续；iPhone 挂断后小米结束、服务停止。
- B：iPhone 打给小米。小米在前台时是 App 自己的铃声；按返回键后改为原生铃声和来电通知，同一时间只有一个在响；点通知回到 App 后又换回 App 铃声，通知消失；在 App 里接听、挂断都正常；再打一次，在 App 里拒接，iPhone 显示对方已拒接，小米铃声和通知都清除。
- C：小米拨出后马上回到桌面（保活服务从拨出时就在），iPhone 在 App 里接听 → 小米在后台接通，麦克风没有静音；iPhone 扬声器切换正常；重新打开小米显示通话页；iPhone 挂断后服务停止。
- D：iPhone 在后台，小米来电后取消 → 横幅消失（`endedRemotely`）。之后出现的「你有一条新消息」是通话记录消息的普通离线推送（第一档推送统一用这句），这部分本次没有改动。
- 没能在真机上验证：通知自带的「接听/拒接」按钮。这个 App 在 MIUI 上默认关闭悬浮通知，展开按钮只会打开 App，所以点不到这两个按钮；没有替你改系统设置。这条路径的 JS 部分有单元测试覆盖，Kotlin 部分只把原来的两行合成了 `act()`。

## /simplify 一轮（12-24，复用、简化、效率、根因 4 个方向）

已改：
- `chatNames` 按会话列表数组缓存（store 每来一条消息都会通知，名单没变就不重算）。
- iOS：2 秒检查只在横幅有来电时运行；去掉 `acceptWhenListed` 的回调和重复的 30 秒计时（「一直没列出就结束」由检查统一处理）；登出时关横幅和撤销 token 并行；`useSystemCalls` 在没有原生模块时直接是空函数，去掉 5 处重复判断。
- `CallCenter.end()` 先等这通电话报给系统的任务完成再结束，去掉 11 次×200 毫秒的轮询（结束比上报先到时，原来要靠轮询等系统列出它）；删掉没人调用的 `rooms()`，`reportEnded` 的类型收窄到 JS 实际会传的 `failed` / `ended`。
- 通话控制器改为接收整份默认媒体（`media`），不再单传 `speaker`；`sound-expo.ts` 并入 `sound.ts`；`CallOverlay` 返回键分支简化；过时的「中国大陆不用 CallKit」注释改为「iOS 17.4 以下」。
- Go：`callPush` 去掉不会发生的错误返回；apns 新增 `token()`、`callCollapseID()`，修正一处双重否定写法。

没改（原因）：
- `a2r.ParseRequest` 替换 voiptoken 里的两步：它把 `**SetReq` 传给校验，`SetReq.Check` 不会被调用，校验会悄悄失效。保留原写法并加了注释。
- `default-media` 合成一个文件：`store.ts` 的 node 测试不加载 React Native，用 `Platform.OS` 会让 83 个测试失败，所以保留两个平台文件。
- 把 `postRTC` 并入 `postChat` 并让其他 5 处已登录请求一起改用：涉及本次改动以外的文件，单独做更合适。`useAppActive`、`subscribeForeground`、`waitAtMost` 推广到旧代码同理。
- 安卓铃声改用插件在打包时复制：现在用一句注释约定两份一致，先不加构建步骤。
- 来电时让 iPhone 后台连接继续收在线通知（就能删掉 `peerLeft` 的补救查询）、系统静音改由 store 统一同步、「没有听筒」由平台层判断：都会改变行为或范围较大，需要你决定。
- VoIP token 每次重连都上报一次（可改成 token 不变就不报）、`dismissCallNotifications` 每次回前台都列一次通知、`setNames` 去抖、网关 Redis 连接池大小：收益小，先不动。

检查：tsc 无错误；lint 0 错误 0 警告；jest 677 个全部通过（ProductChatRow 两个套件加载失败，改动前就是这样）；node 测试 965 个通过；Go 两个仓库的 build、vet、test 通过。

真机（重新打的 iOS 和安卓本地包）：
- 横幅响铃时对方取消 → 4 秒内消失（新的 `end()`）。
- 在横幅上拒绝 → 小米显示「对方已拒接」。
- 在横幅上接听后接通，小米挂断 → iPhone 的系统通话随之结束，麦克风指示消失。
- iPhone 打给小米：在前台响 App 铃声，按返回键后改为原生铃声和通知，回到 App 后换回 App 铃声、通知消失，接听后接通，挂断后保活服务停止。

## 代码审查后修的 4 个问题（12-24）

- `CallCenter.end()`：等上报完成后，如果系统还没列出这通电话，再找最多 2 秒（恢复上一轮删掉的兜底重试）。上报失败时清掉 `reports` 里的记录。
- apns：VoIP 推送因非 token 失效的原因失败（超时、5xx 等）时记一条警告，改发普通来电通知，不再让来电完全不响。新增测试 `TestFailedVoIPPushStillNotifiesTheCall`。
- 在横幅上按静音：同时写进 `calls.setMediaPreference`；如果这通电话 App 里还没列出，先记在横幅这边，列出时再写入。这样通话页还没打开时按的静音不会丢。新增 UI 测试。
- 登出：等待撤销 VoIP token 结束后，再确认一次会话没变；变了就不再退出新会话。新增 store 测试。
- 顺带修了 `collapseID` 注释错位。

检查：tsc、lint 干净；jest 678 个通过（CallScreen 在全量并发跑时偶发失败一次，单独跑和重跑都通过）；node 966 个通过；Go 两个仓库测试通过。本地 docker 已换成 `push-server:push7`、`push-chat:push6`。

真机：横幅来电时对方取消，横幅消失；在横幅上接听后打开通话页，App 里静音和取消静音状态稳定、不来回跳；小米挂断后 iPhone 结束，小米保活服务停止。「通话页打开前在横幅上静音」和「VoIP 推送失败改发通知」在真机上无法直接触发，由单元测试覆盖。
