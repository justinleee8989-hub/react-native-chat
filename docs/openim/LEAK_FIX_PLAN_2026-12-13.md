# 内存泄漏修复方案（2026-12-13）

根本原因已经用调试包确认过，证据见 `UI_STRESS_TEST_2026-12-13.md` 的 1a、1b 节。本文只写怎么改、怎么验证，还没有改代码。

## 问题 A：进过归档后，每进出一次聊天就泄漏一整套页面（主要问题）

### 根本原因

1. 库里的聊天列表 `src/ChatList/index.tsx`（第 182–195 行）用 `useEffect` 注册了 Android 返回键处理。处理顺序是：关闭多选、清空搜索、关闭归档；都不需要时才交给系统。
   - 这套处理是为库自己管理的状态设计的：多选、搜索、在列表内展开的归档文件夹。
   - 但 App 把归档做成了单独的页面（路由 `/chats/archived`），用 `isArchiveOpen={true}` 由外部控制。这时「关闭归档」就是返回上一页，本该交给导航来做。
   - 这个处理不分页面是否在前台：页面被压到下面以后，它仍然会接住返回键。
2. 返回键被接住后，会调用 App 传入的 `onArchiveOpenChange(false)`。App 在 `ChatListScreen.tsx` 第 308–309 行执行 `open('/(tabs)/chats')`，归档页的 `open` 是 `router.push`，于是压入一份新的首页。
3. 归档页本身留在栈里没有卸载，所以它的返回键处理之后一直有效：每次在聊天里按返回键，都被它接住，再压入一份首页。结果是：
   - 根栈只增不减，每层都是完整的首页加聊天页（约 900 个 View、45 MB）；
   - 在首页按返回键退不出 App，会退到另一份首页。
4. 还有一个独立的小问题：归档页左上角返回箭头（`ChatListScreen.tsx` 第 270–273 行）是 `router.replace('/(tabs)/chats')`。它把归档页换成一份新的首页，原来那份首页留在下面不释放，每用一次箭头多留一份。这一点 iPhone 上也一样：iPhone 没有返回键，但有这个箭头。iPhone 部分是从代码推断的，没有实测。

### 修改

**A1（根本修复，在库里）：外部控制归档时，库不再接住返回键去关闭归档**

`src/ChatList/index.tsx` 改为只有在库自己管理归档（`isArchiveOpenProp === undefined`）时，才在返回键时关闭归档：

```ts
else if (isArchiveOpen && isArchiveOpenProp === undefined)
  setIsArchiveOpen(false)
```

- **外部控制时：** 返回键交给导航，由导航弹出归档页，归档页卸载后它的处理也随之注销。
- **影响范围：** 库自己管理归档时（单独使用库的场景）行为不变；多选、搜索两项不动。
- **结果：** App 的 `onArchiveOpenChange(false)` 就不会再从返回键触发了。

**A2（App）：归档页的返回箭头改为返回上一页**

`ChatListScreen.tsx` 第 270–273 行改成和 `ProductPage`、`ProductChatHeader` 一样的写法：

```ts
() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/chats'))
```

- 只有直接打开 `/chats/archived`、下面没有页面时（比如从链接打开），才用 `replace` 回首页。
- 桌面网页版（`canGoBackInSection`）仍走原来的判断，不受影响。

**A3（App）：`onArchiveOpenChange` 不再用 push 去首页**

- 改成 `expanded ? open('/chats/archived') : router.back()`。
- 或者直接只处理 `expanded === true`：App 传给列表的 `chats` 里没有已归档会话，库不会画出它自己的归档行。所以做完 A1 后，这里实际上只剩 `true` 一种情况。
- 这样即使以后别的入口触发「关闭」，也不会压入新的首页。

### 为什么不改别处

其他 `router.replace('/(tabs)/chats')` 都查过：
- `CallScreen`、`MissingConversation`、`shared.tsx`、`ProductChatHeader` 都是只在 `canGoBack()` 为假时才用；
- `SessionGuard`、`AccountScreen` 是登录状态切换时用，那时栈里没有首页。

这些都不会叠出重复的首页，不需要改。

## 问题 B：按返回键退出 App 后，旧窗口释放不掉

### 根本原因

1. 内存快照里的引用链：`FabricUIManager.mListeners → MaintainVisibleScrollPositionHelper → ReactScrollView → ThemedReactContext → MainActivity`。
2. 消息列表给原生滚动列表设了 `maintainVisibleContentPosition`。App 用的是 Legend List，它会把这个属性传给原生 ScrollView（`@legendapp/list/react-native.js:6646`）。（原先这里写成「App 用 `inverted` 引擎」，是笔误：倒置列表原型从没在测试包里打开过，已于 12-13 移出代码。）
3. React Native 0.88 的 `ReactScrollView` 有缺陷：属性一设上就 `start()` 注册监听，只有在 `onDetachedFromWindow` 时才 `stop()`；回收视图时只把它设成 null，也不调 `stop()`。
4. 首页在后台预加载的聊天页从来不会显示到窗口上（快照里 `mAttachInfo` 为空），所以永远不会触发「从窗口上拿下来」，监听器一直留着。窗口被关掉后，这个监听器就抓着整个旧窗口。
5. 每个窗口正好留下一个（快照里 3 个旧窗口加 1 个当前窗口，共 4 个）。

### 修改

**B1（根本修复，在 React Native）：先确认新版本是否已修，没修就向 React Native 提交补丁**

- 补丁内容：`setMaintainVisibleContentPosition` 只在 `isAttachedToWindow` 时 `start()`，回收视图时先 `stop()`。
- 本项目的 `react-android` 用的是 Maven 上预编译好的包，改 `node_modules` 里的源码不会生效，所以这一步只能等上游修复，或者以后升级 React Native。

**B2（本项目内的修复，在库里，可以热更新）：页面真正显示过之后，才给消息列表设 `maintainVisibleContentPosition`**

- 给 `Chat` 加一个属性，例如 `isListActive`，默认 `true`，不影响其他使用方。
- `InvertedMessagesContainer` 在这个属性为 `false` 时不传 `maintainVisibleContentPosition`。
- App 的 `ChatScreen` 在页面第一次获得焦点之前传 `false`（`useChatEntryReady` 已有 `focus` 时机）；获得焦点之后一直传 `true`。
- 这样后台预加载的页面不注册监听。显示过的页面会挂到窗口上，离开窗口时 React Native 会正常 `stop()`。
- **要注意的风险：** 属性从无到有的那一刻，原生会新建监听，不会移动当前的滚动位置（只在之后内容变化时才起作用）。预加载页在后台时不需要保持滚动位置，它本来就停在最新消息处。打开时会不会跳动，要在真机上逐帧确认（用压力测试的录屏和闪烁检测）。

**B3（可选，需要你决定）：在首页按返回键时把 App 切到后台，而不是关掉窗口**

- **现状：** `MainActivity.invokeDefaultOnBackPressed` 的注释写的是「和 Android 12 一样，切到后台而不是关闭」。但实测 Android 14（MIUI）会关掉窗口，系统日志是 `wm_finish_activity … app-request`。
- **改法：** 在 SDK 31 及以上也调用 `moveTaskToBack(true)`。
- **好处：**
  - 再打开时不用重建窗口和整套页面，更快；
  - 实际使用中也就不会再触发问题 B。
- **代价：** 进程在后台多留一会儿。
- **改动位置：** 这是原生改动，`android/` 目录是生成的，要改在配置插件（`plugins/withSystemBarsFollowNightMode.cjs` 同类的插件）里，需要新的安装包。
- **和 B2 的关系：** 它不能代替 B2，因为窗口还会因为别的原因重建，B2 才是修根本原因。

### 同类风险（顺带查一下，不一定要改）

库里其他返回键处理（`useChatSelection`、`EmojiKeyboard`、`MediaViewer`）只在自己的状态打开时才注册，比 ChatList 安全。但它们同样不区分页面是否在前台：

- **例子：** 聊天里多选消息后，如果打开一个新页面（比如转发选择页），却没有先退出多选，那么在新页面按返回键会先退出多选，而不是关闭新页面。
- **要做的：** 修 A 时顺带在真机上试一下转发流程。如果确实有这个问题，再统一用一个只在页面处于前台时生效的处理方式。

## 测试

**单元测试（库，`src/__tests__/chatList.test.tsx`）**
- 外部控制且 `isArchiveOpen={true}` 时，按返回键返回 `false`，不调用 `onArchiveOpenChange`。
- 库自己管理归档、归档已展开时，按返回键仍然会收起归档（行为不变）。
- `isListActive={false}` 时，原生列表没有 `maintainVisibleContentPosition`；变为 `true` 后才有。

**单元测试（App）**
- `ChatListArchive.ui.test.tsx`：归档页的返回箭头在 `canGoBack()` 为真时调用 `router.back()`，不调用 `replace`。
- `ChatScreen`：第一次获得焦点前，`isListActive` 为 `false`。

**真机（正式包，小米和 iPhone 都测）**
- 重跑 `arch.sh`（先进归档，再进出群聊 10 次）：View 应在 3,000 以下来回，不能一直涨。
- 打开归档 → 按返回键 → 进出群聊 3 次 → 在首页按返回键：应直接退出 App，不能退到另一份首页。
- 重跑 `exitloop.sh`（按返回键退出再打开，10 次）：Activity 数保持 1，View 不累积。
- 重跑 1 小时混合测试 `mix.sh 12`：内存稳定在 500 MB 以内，进页面约 0.1 s，不崩溃。
- iPhone：用归档页的返回箭头进出 10 次，再进出聊天，看是否变慢；可以的话用 Instruments 看内存。
- 进聊天的录屏用 `flicker` 检查，确认 B2 没有造成打开时跳动。
- 用调试包再抓一次内存快照：已销毁的 `MainActivity` 应为 0，`SurfaceMountingManager$ViewState` 应在 1,000 左右。

## 发布

- A1、A2、A3、B2 都是 JS 改动，可以放进热更新包 v27。
- B3 是原生改动，要和已经在排队的新安装包一起发（深色系统栏插件、`ProtectedMediaView.kt`）。
- B1 是上游的事，只记录下来，不影响本次发布。

## 需要你决定

1. 是否做 B3（按返回键切到后台而不是关闭窗口）。
2. 改动顺序：建议先做 A1 到 A3（影响最大、改动最小），在真机验证通过后再做 B2。

## 已实施（2026-12-13 下午）

按你的决定做了 A1、A2、A3 和 B3；B2 还没做。

**改动**
- A1：`src/ChatList/index.tsx` 外部控制归档时，返回键不再去关闭归档。
- A2、A3：`example/features/im/conversations/ChatListScreen.tsx` 新增 `leaveArchive`。
  - 原生端：有上一页就 `router.back()`，没有才 `replace('/(tabs)/chats')`；网页端保持原来的行为。
  - 归档页的返回箭头和 `onArchiveOpenChange(false)` 都走它。
- B3：新增配置插件 `example/plugins/withBackKeepsAppAlive.cjs`，已登记在 `app.json`。
  - 在首页按返回键一律 `moveTaskToBack(false)`；不是任务的根窗口时，仍按原来的方式关闭。
  - 本地生成的 `android/.../MainActivity.kt` 已用同一个函数改好（`android/` 不在 git 里）。
  - 找不到要替换的方法时，构建会直接报错，不会悄悄漏掉这个修复。

**测试**
- 新增测试：
  - 库 `chatList.test.tsx` 2 个（自己管理归档时返回键收起归档；外部控制时不接返回键）；
  - App `ChatListArchive.ui.test.tsx` 2 个；
  - 插件 `scripts/back-keeps-app-alive.test.cjs` 2 个。
  - 库和 App 的新测试都确认过：改动前失败，改动后通过。
- 全量测试：库 554、App 界面 592、openim 948（加上插件测试），全部通过；类型检查和 lint 都没有错误。
- 库的快照测试要在 `TZ=Europe/Paris` 下跑（`npm test` 已经设好）；直接运行 `npx jest` 会因为时区不同，有 3 个快照不一致。

**真机（正式包 xim-clean-leakfix，小米）**
- 进归档后按返回键、进归档后点返回箭头，都回到原来的首页。
- 接着进出群聊 10 次：View 2,468 个，Activity 1 个。修复前同样的操作是 1 万个以上。
- 在首页按返回键回到桌面：进程和窗口都还在，系统日志里没有 `wm_finish_activity`；再打开就是原来那个窗口。
- 1 小时混合测试（`mix.sh 12`，每轮都进出归档、断网、切后台、按返回键退出）：

| | 修复前 | 修复后 |
|---|---|---|
| 内存 | 1.2 → 2.7 GB，崩溃 1 次 | 480–610 MB，上下波动，没有一直涨 |
| View | 每轮多约 1 万个 | 700–2,900 个来回 |
| Activity | 32 个 | 1 个 |
| 空闲 CPU | 30–157% | 7–11% |
| 进入页面 | 0.75–1.2 s | 100–150 ms |

**iPhone（同版正式包，2026-12-13 14:44–14:53 补测）**
- 先把 nox 归档，测完再取消归档，账号恢复原样。
- 归档页的返回箭头和从左边缘侧滑返回，都回到原来的首页，没有出现第二个首页。
- 内存（Instruments Activity Monitor，`.xim-build-tmp/ui-remote/iosmem.sh`）：

| 操作 | 内存 |
|---|---|
| 开始 | 196 MB |
| 进归档后点返回箭头 5 次 | 197 MB |
| 再进出群聊 10 次 | 231 MB |
| 进归档后侧滑返回 5 次 | 248 MB |
| 再进出群聊 10 次 | 259 MB |
| 返回箭头 5 次，再进出群聊 10 次 | 239 MB |

- 内存有升有降，没有随着操作次数一直涨；CPU 一直在 1–2%。

**还没做**
- B2：后台预加载的聊天页先不设 `maintainVisibleContentPosition`。做了 B3 之后，在首页按返回键已经不会关闭窗口，B2 只在窗口因为别的原因被重建时才有用。
- 热更新包 v27 和新安装包：按原计划放到最后。B3 是原生改动，要随新安装包发。
- 没有提交代码。

## B2 暂不做，React Native 的缺陷先记在这里（2026-12-13）

**决定**
- 不做 B2，也不向 React Native 提交问题报告。

**为什么不做 B2**
- 做了 B3 之后，窗口只会因为以下原因重建，每次只多留下一个窗口（约 930 个 View），不会随着正常使用一直累积：
  - 在系统设置里改了手机语言、字体大小或显示大小（`locale`、`fontScale`、`density` 不在 `configChanges` 里）；
  - 打开了开发者选项里的「不保留活动」。
- 切到后台后被系统杀掉不会泄漏，因为整个进程都没了。
- 热更新重新加载（`Updates.reloadAsync`）会换掉整个 React 实例，旧的监听器应该随之释放，但没有在真机上验证。
- B2 要改消息列表保持滚动位置的方式，可能让打开聊天时跳一下，为这种少见的情况冒这个险不划算。

**React Native 的缺陷（0.88.1，安卓 `ReactScrollView.kt`）**
- `setMaintainVisibleContentPosition` 一设上属性就 `start()`，向 `FabricUIManager` 注册监听，不管这个视图有没有显示到窗口上。
- 只有 `onDetachedFromWindow` 时才 `stop()`；回收视图时只把它设成 null，不调用 `stop()`。
- 一个从没显示到窗口上的滚动列表，它的监听就永远注销不掉。本项目里就是 `router.prefetch` 在后台预加载的聊天页。
- 2026-12-13 搜索过，没找到相关的问题报告或修复记录。

**以后升级 React Native 时**
- 先看 `ReactScrollView` 的这两处有没有改。如果改成「只在显示到窗口上时才 start」或「回收时先 stop」，就不需要 B2。
- 如果没改，又确实遇到窗口重建后变卡，再做 B2。
- 怎么检查：用可调试包按上面任一方式让窗口重建几次，抓内存快照，用 `.xim-build-tmp/ui-remote/hprof.py path com.anonymous.example.MainActivity 3 mDestroyed=1` 看已销毁的窗口还在不在。

## 复测：测试环境正式包 + 热更 v27（2026-12-13 晚）

**测试对象**
- 提交 `6235a72` 打的测试环境包：小米 `com.anonymous.example` versionCode 15，iPhone Release；
- 两台都已加载热更 v27。
- 测前把 nox 临时归档，测完已取消归档，账号恢复原样。
- 脚本和原来相同。`sx.sh` 的包名改成可用 `XP` 指定，本次用 `XP=com.anonymous.example`。原始记录在 `.artifacts/stress-20261213/soak.log`。

**小米**

| 测试 | 结果 |
|---|---|
| `arch.sh`：进出归档 10 次，再进出收藏夹 10 次、群聊 10 次 | View 485 → 1,424，Activity 始终 1。修复前同样操作超过 1 万。 |
| `exitloop.sh`：Home 切后台再打开 10 次，返回键退出再打开 10 次 | View 一直是 621，Activity 1。系统日志里没有 `app-request` 的 `wm_finish_activity`，只有测试开始时强制停止留下的记录。 |
| `mix.sh 12`：1 小时混合测试 | 见下 |

`mix.sh 12` 的结果（19:33–20:10）：
- 内存（PSS）：428 → 595 MB，中间在 465–559 之间上下波动。修复前是从 1.2 GB 涨到 2.7 GB，还崩溃一次。
- View：795–2,604 之间来回，不会一直涨。
- Activity：始终 1。
- 进页面：100–150 ms。
- 没有崩溃，crash 日志里也没有记录。
- 其中两轮的读数是 0，是 MIUI 的 meminfo 偶尔返回空值，不是 App 的问题。
- 脚本里「idle CPU」一栏这次全是 0.0%：测试包的包名在 `top` 输出里被截断，脚本匹配不到，这一栏无效。测完手动采样一次 CPU 是 12.6%，当时 App 刚结束操作，还在前台。

**iPhone**（`iarch.sh`，Instruments Activity Monitor）

| 操作 | 内存 |
|---|---|
| 开始 | 107 MB |
| 进归档后点返回箭头 5 次 | 141 MB |
| 再进出群聊 10 次 | 163 MB |
| 进归档后侧滑返回 5 次 | 178 MB |
| 再进出群聊 10 次 | 193 MB |
| 返回箭头 5 次，再进出群聊 10 次 | 188 MB |

- 前几轮内存在涨，最后一轮回落，和下午那次测试的走势一样。CPU 在 1–2%。
- 测完回到的是原来的首页，没有多出一份。

**结论**
- 测试环境包和热更 v27 上，A、B 两个泄漏都没有再出现。
- iPhone 这次只测了约 7 分钟（19:30–19:37），没有做 1 小时长测。
