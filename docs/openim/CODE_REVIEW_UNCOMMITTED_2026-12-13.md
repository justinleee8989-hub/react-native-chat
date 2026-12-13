# 未提交改动的代码风格与架构审查（2026-12-13）

只审查、不改代码。

> **处理结果（2026-12-13）**：用户要求「修复审查报告里要改的那些问题」，第一节全部已改，详见文末「修复记录」。

## 范围和方法

- **范围：** `react-native-chat` 工作区里全部未提交的改动，共 230 个文件。
- **不审：**
  - 永不提交的本地 QA 文件：`example/features/im/config.ts`、`config.test.mjs`、`calls/CallScreen/useCallConnection.ts`；
  - yarn 锁文件和缓存；
  - `docs/`。
- **第一轮（找问题）：** 按目录分 5 组，交给 5 个代理同时审查，对照的是 `AGENTS.md` 和旁边已提交的代码。
- **第二轮（核实）：** 每条结论都回到代码里重新看。看的内容包括：
  - 代码注释；
  - `docs/openim` 里的设计记录和用户决定；
  - HEAD 里已提交代码的写法；
  - 编译器退出标记（`'use no memo'`）、平台限制等特殊处理。

  每条按下面三类给出结论：
  - **要改：** 确实偏离了约定，值得改；
  - **有意为之：** 有明确的原因或先例，不改；
  - **不值得改：** 说法本身没错但收益太小，或者第一轮看错了。

**第一轮的结论有将近一半在核实时被推翻了。** 原因主要有三种：
- 有特殊处理，比如 `'use no memo'`、平台限制、文档里记录过的决定；
- 已提交代码本来就是这样写的；
- 第一轮看错了行号或逻辑。

---

## 一、核实后确实要改的

### 需要你决定

1. **新的消息列表引擎（倒置 FlatList）留不留。** ✅ 2026-12-13 用户决定移除：已删掉 `InvertedMessagesContainer.tsx`、`setMessageListEngine` 及其导出和 `ChatScreen` 里的开关，原型存档在 `.artifacts/inverted-list-prototype-20261213/`。下面的说明保留作记录。
   - 它是有文档记录的原型（`UI_STABILITY_ROOT_CAUSE_PLAN_2026-12-09.md:225-250`「阶段 3/4」），通过 `EXPO_PUBLIC_XIM_LIST_ENGINE=inverted` 打开。所有打包脚本都显式取消这个变量，所以真机和热更新用的都是原来的 Legend 列表。
   - 但它以原型的形式进了库的公开接口：
     - `src/index.ts:58` 导出了一个全局开关 `setMessageListEngine`；
     - 库的注释里写着「PROTOTYPE」，还引用了 `docs/openim` 的文档；
     - App 一加载 `ChatScreen/index.tsx:65-67`，就会改动这个全局开关。
   - **两个选择：**
     - **采用：** 改成 `Chat` 的正式属性；补上原型缺的浮动日期、未读、定位到未读等功能；修掉 `scrollToKey` 不返回 Promise 的问题（`InvertedMessagesContainer.tsx:175-179`）和卸载时没清理的定时器（`:186`）；去掉渐变判断的重复。
     - **不采用：** 提交前把它从库里拿掉，或者至少不从 `src/index.ts` 导出。

### 小而明确的改动

| # | 位置 | 问题 | 改法 |
|---|---|---|---|
| 2 | `application/messaging.ts:1038-1045` | `reset()`（退出登录时调用）没有清空 `waitingPending`。里面是上一个账号已解密、还没发出的消息；`messaging` 是模块级单例，所以这些消息会一直留在内存里，直到进程结束。界面上读不到（键里带着 generation），但不该留着 | 在 `reset()` 里加 `waitingPending.clear()` 和 `lateReads.clear()` |
| 3 | `messages/ComposerEnhancements.tsx:75`、`messages/ProductInputToolbar/usePanelSlot.ts:45` | 在渲染过程中写 ref。App 里已提交的代码都是在 `useLayoutEffect` 里写，比如 `application/connection-status.ts:40`、`calls/CallScreen/index.tsx:107` | 改到 `useLayoutEffect` 里写 |
| 4 | `contacts/PersonScreen.tsx:102` | `eslint-disable` 了 `react-hooks/exhaustive-deps`，而 HEAD 的 App 代码里一处都没有。注释说明了意图：只在挂载时读一次缓存 | 用 `useEffectEvent` 包住读取缓存的那部分，去掉禁用注释 |
| 5 | `groups/GroupAnnouncementScreen.tsx:46-47`、`:25` | 自己写了一套管理权限判断，和 `domain/group-management.ts:18` 的 `groupManagementPermissions` 两套规则并存；没有登录会话时，账号键会拼成 `"undefined:undefined"` | 改用 `groupManagementPermissions`；照 `GroupManagementScreen.tsx:38-44` 加上会话包装 |
| 6 | `plugins/withSystemBarsFollowNightMode.cjs:31-34` | 找不到插入点时什么也不做，构建会悄悄缺掉这个修复。另外两个插件遇到同样情况都会直接报错 | 改成报错；可选：加一个测试 |
| 7 | README / `llms.txt` | 新的公开属性 `isLocatingMessage` 没写进文档（AGENTS.md:174）；`scrollToMessage` 现在返回 Promise，README:638 也没写 | 各补一条。`useChatKeyboard` 先不写进 README：其中的交接方法按计划以后要删，最多在源码里标「内部、不稳定」 |
| 8 | `src/components/BubbleBackground.tsx` | 从 291 行涨到 396 行，这次改动让它超过了 300 行的上限（AGENTS.md:57） | 把 `useGradientSlider` 等（:66-160）挪到已有的 `bubbleGradientGeometry.ts` |
| 9 | `src/gestures/listMessageGestures.tsx:136-141` | 「当前滑开的是哪一行」是手写的订阅，一变化就唤醒每一行；库里专门有 keyed store 来避免这种情况（`src/store.ts:6-9`，AGENTS.md:145） | 只把 `activeSwipe` 换成 `createKeyedStore` 和 `useKeyedValue`。行视图那张 Map 不是渲染状态，手写没问题，保持原样 |
| 10 | `infrastructure/e2ee/group-keys/device-directory.ts:72` | 参数从 3 个变成 5 个位置参数，调用方 `session.ts:54` 要传 `undefined` 占位；同类工厂函数都是接收一个选项对象 | 第 3 个参数改成 `{ now, store, offline }` |
| 11 | `application/messaging.ts:389` 和 `:578` | 新加的 `settled` 和已有的 `connectionWithin` 是同一种写法：订阅状态，等条件满足或超时 | 抽一个 `waitFor(predicate, ms)`，两处都用它 |
| 12 | `application/runtime.ts:292` 和 `application/store.ts:865` | 这次新加了两个一样的浅比较 | 只保留 `sameFields`，`shallowEqual` 调用它 |
| 13 | `application/messaging.ts:707,984` | `sendSucceeded?.()` 的可选链只是为了照顾测试替身 | 在 `messaging.test.mjs:22` 的替身里补上这个方法，去掉 `?.` |
| 14 | `useChatRows.tsx:129`、`useMessageExtras.ts:110`、`useGroupReadCount.ts:32` | 同一个「查刚发出消息的服务器序号」的分页调用写了三遍 | 在 `application/store.ts` 加一个 `serverSequencePage(conversationID)` |
| 15 | `calls/CallOverlay.tsx:215-237` | `MediaRow` 复制了 `CallMediaControls.tsx:63-93`，而这两处必须长得一模一样 | 抽出一个只负责显示的按钮行，两处共用 |
| 16 | `navigation/DesktopNavigation.tsx:176-181` | 把 `releasePreparedChat`（:112-118）又写了一遍 | 提到模块级，两处共用 |
| 17 | `messages/ConversationAssetsScreen.tsx:34` | 外层组件只用到 `session`，却多订阅了配置和会话列表 | 改成 `useOpenIM('session')` |
| 18 | `groups/GroupScreen.tsx:39` | 父组件已经拿到了 session，这里又调用一次 `useOpenIM('session')` | 把 account 作为属性传下来 |

### 纯整理（几分钟就能改完）

- `ComposerEnhancements.tsx:37-41`：新常量插在了原来的 JSDoc 和 `useComposerEnhancements` 之间，说明注释挂到了常量上。把常量移到 JSDoc 上方。
- `MentionPicker.tsx:51` 和 `ComposerEnhancements.tsx:92` 各拼了一份「@所有人」成员对象，应在 `domain/mention.ts` 加一个工厂函数。另外，后一处放在 `useRef` 里，名字会固定成第一次渲染时的语言。
- `ProtectedMedia.tsx` 和 `.web.tsx` 共有 5 处 `!!media.thumb && media.thumbSize !== undefined`，抽成 `hasThumbnail(media)`。
- `src/gestures/listMessageGestures.tsx` 自己定义了 `styles.fill`，改用库里已有的 `stylesCommon.fill`。
- `src/MessagesContainer/useMessageRows.tsx:84` 的 `oldestID` 改成 `oldestId`，因为库里一律写 `Id`。
- 删掉 `src/__tests__/drawDistanceVersion.test.tsx`、`earlierHistory.test.tsx` 和 `listMessageGestures.tsx:106` 的行尾空格。eslint 没报，只是因为没配这条规则。
- `GroupManagementScreen.tsx:74` 的注释过时了：`edit=notice` 现在只从公告页过来。
- `app/_layout.tsx:59-61`：JSX 注释挤在 `<StartupReadinessProvider>` 那一行，`ThemeProvider` 的缩进也不对。
- ✅ 已改正：`docs/openim/LEAK_FIX_PLAN_2026-12-13.md:64` 写的「App 用 inverted 引擎」是错的，真机用的是 Legend 列表。Legend 也会给原生滚动视图设 `maintainVisibleContentPosition`（`@legendapp/list/react-native.js:6646`），所以泄漏的原因和修复都不受影响。

---

## 二、核实后不用改的

### 有意为之（有明确的原因或先例）

| 第一轮的说法 | 实际情况 |
|---|---|
| 库手势用 `.value`，违反编译器规则 | `listMessageGestures.tsx:182` 和原来的 `SwipeToReply.tsx:88` 一样，用 `'use no memo'` 退出了编译器，不会触发 `check-compiled` |
| 首页快照删了「不存解密预览」的检查，安全约束变弱了 | 有记录的设计改动（`UI_STABILITY_…:666`）：快照改存在加密存储里，为的是断网时也能显示预览（用户要求「断网期间必须正常显示消息」） |
| `sealed-storage` 照抄了密钥存储 | 两者的失败策略是故意不同的：密钥存储按账号隔离，丢了钥匙串密钥会直接报错，避免悄悄丢掉密钥；界面缓存用一个全局密钥，丢了就整个清掉重建。共用代码会把两种策略绑在一起。网页端已经共用了底层的密钥函数 |
| `assets-service` 越层直接调用 SDK 客户端 | 服务器上的历史全是密文，从服务器读，素材页只能是空的，所以改读本机已解密的历史（`UI_STABILITY_…:589,598`）。store 里没有合适的函数；HEAD 里也有界面直接导入客户端的先例 |
| `CallOverlay` 自己搭顶层，没用 `TopLayer` | `TopLayer` 会盖在所有 modal 之上，会挡住通话页；这一层必须在通话页下面（`CallOverlay.tsx:17,51-54`） |
| `CallHistoryScreen` 手写返回键监听 | 它是根标签页。传 `onBack` 会让编辑时出现返回箭头，所以手写；那里有注释说明 |
| `ProductChatRow` 的 `React.memo` 比较函数 | 有注释，也有文档记录的性能原因（`UI_STABILITY_…:84,157`） |
| `imHistoryStart` 临时字段要强转才能读 | HEAD 里的 `imRaw` 就是同样的写法；这个字段属于布局，不属于领域模型 |
| `MessagesContainer` 强转读 `onPressMessage` | 这个属性在 `ChatProps` 上，运行时由 `Chat` 透传下来；HEAD 的 `Bubble/layout.ts`、`InputToolbar` 也是这样写的 |
| 列表手势和逐行手势的动画重复 | 两条路径都要保留：网页端、原型和关掉手势的消息用的是逐行手势。常量放在 `gestures/`，依赖方向才是对的。列表版需要的事件参数，`useRowSwipe` 拿不到 |
| 双层 `requestAnimationFrame` | 有注释；库和 App 里早就这样用（`BubbleMenu`、`useMessageListLayout`、`SessionGuard`） |
| `usePanelSlot` 复制了库的 `SETTLE` 曲线 | 库里本来就有两份这条曲线；注释写明必须一致；为一个常量扩大库的公开接口不划算 |
| `client.ts` 一导入就给 SDK 打计时补丁 | 只在诊断开关 `EXPO_PUBLIC_OPENIM_ENTRY_TRACE=1` 打开时生效，只记录方法名，有文档 |
| `GroupsScreen` 吞掉了待处理数量的错误 | 在 HEAD 里，数量和群列表放在一起请求，数量一失败整个列表就出不来，断网时群列表也看不到。现在拆开了，角标请求失败就保留上次的数，有注释说明 |
| patch 改成通用名 `-xim.patch` | 键盘、偏移、标题几处修复合并成了一个文件（`UI_STABILITY_…:799,817`） |
| `useRemembered` 用 ref 保存最新回调，而不用 `useEffectEvent` | 这正是 AGENTS.md:133 规定的写法，在 HEAD 里也更常见 |
| 页面直接导入 infrastructure 的存储 | HEAD 的 `MyScreen`、`CallHistoryScreen` 都是这样写的 |

### 不值得改（或第一轮看错了）

- **`ChatScreen/index.tsx` 有 462 行，组件里有 `try/finally`：**
  - 它本来就是拆好的目录结构，HEAD 时已有 393 行；
  - HEAD 里的 hook 中也有 `try/finally`；
  - 想严格按规则来，可以改成一行 `.finally(...)`。
- **`chatKeyboard.ts` 超过 300 行：** 新增的是键盘和面板的交接状态机。计划文档写明，根治方案落地时会整体删掉（`UI_STABILITY_…:59,69`），现在拆分很可能白做。
- **`MessagesContainer/index.tsx`、`SwipeToReply.tsx` 超长：** HEAD 时就已超过上限，不是这次改动造成的，可以以后单独拆。
- **原型容器里的重复代码：** 原型阶段不值得整理；如果决定采用，再一起处理（见第一部分第 1 条）。
- **加密模块导入应用层的连接状态：** 那个文件只依赖 react 和一个错误类型，不会造成循环依赖；HEAD 里 infrastructure 导入 application 的先例更重。
- **提及判断应该放到 domain：** 只有一处用到，逻辑才 3 行。
- **`useOpenIMSelector` 在渲染时读写 ref：** 读写发生在 `getSnapshot` 回调里，不在渲染过程中，和官方 `useSyncExternalStore/with-selector` 的写法一样。
- **两处键盘监听：** 做的事不同。一处记录键盘高度（只在 iOS），另一处结束「等待键盘」状态。
- **`InAppNoticeBanner` 的等待和 `useChatEntry` 重复：** 共同的部分只有一个 `Promise.race`，常量已经共用了。
- **会话行的附件文案和 `messageSummary`：** 用途不同。一个给会话列表的库接口，一个给引用和回复栏。
- **账号键在各处各自拼写：** HEAD 里已有 36 处这种写法，要统一应另开一次整理。
- **其余几处，HEAD 里同样如此或另有原因：**
  - `_layout.tsx` 设置深浅色：这个文件本来就放应用级的副作用；
  - 插件回调参数叫 `next` 还是 `mod`、测试文件名、`mockRestore` 不放在 `finally`：HEAD 里同样如此；
  - `PressableBubbleRow` 里两种组件写法混用：HEAD 就已经混用；
  - `chatKeyboard.ts:844,866`：行号不存在，文件只有 385 行；对应的依赖数组写法 HEAD 里也有；
  - `LinkMatcher.accept`：README 本来就没有列出 matcher 的各个字段；
  - `AboutScreen` 的吉祥物：注释说明了是有意和登录页用同一个标志。
- **第一轮误判的运行时问题：**
  - `device-directory` 的并发 `forget`：失败时回写的值和 `forget` 写的一样，不会覆盖；
  - `FriendRequestsScreen` 读到旧的 `received`：ref 每次渲染都会更新，读到的是最新值；
  - `MentionPicker` 判断「最后一行」：数组前面多了「所有人」一项，所以判断是对的；
  - `lateReads` 不清理：每个条目读完就自己删掉。
- **`StorageScreen` 没登录时写空账号键：** 确实会写，但写的是整机的缓存用量，没有任何账号会读这个键，无害。

---

## 修复记录（2026-12-13）

第一节的 2–18 和「纯整理」各项都已改完。下面只列做法和报告里写的不一样的地方，以及有意没改的部分：

- **4（PersonScreen）**：没有用 `useEffectEvent`。effect 里直接查 `remembered.get(account, id)`：有缓存就不再读取，所以依赖写全也不会重复读。禁用注释已去掉。
- **8（BubbleBackground 超过 300 行）**：`useGradientSlider`、`visibleBottom`、`layerGeometry` 等搬进了新文件 `src/components/useGradientSlider.ts`，没有并入 `bubbleGradientGeometry.ts`。原因是后者只放纯几何计算，不依赖 reanimated。BubbleBackground 现在 290 行。
- **11**：公共函数名叫 `stateWithin(holds, wait)`，`settled()` 和 `connectionWithin()` 都改为调用它。
- **15（通话按钮行）**：新增 `CallMediaRow`（`calls/CallPresentation.tsx`），通话页和悬浮窗共用。悬浮窗里「呼出响铃中」那一行是 HEAD 就有的，按钮和行为都不一样，所以没合并。`CallScreen.ui.test.tsx`、`CallOverlay.ui.test.tsx` 的 mock 已补上 `CallMediaRow`。
- **6**：插件找不到插入点时会报错。新增测试 `example/scripts/system-bars-follow-night-mode.test.cjs`，已登记到 `test-openim.cjs`。生成的 MainActivity 与之前一致。
- 公告页可以再接 `useDirectoryEvents`，让成员角色变化时实时刷新。这是可选项，这次没做。

**验证**：
- 自动测试：库 554/554、im-ui 592/592、App node 测试 951/951 全部通过；根目录和 example 的 tsc 通过；改动文件的 eslint 通过；lib 已重新编译，`check-compiled` 通过。
- 正式包（release，未设 `EXPO_PUBLIC_XIM_LIST_ENGINE`）真机检查：
  - 小米：9 个压力场景（面板、滚动、聊天信息、长按菜单、通讯录、我的、通话、会话列表、快速进出聊天）都没有崩溃，进程没有重启。另外手动检查了滑动回复、已读人员页、@所有人 选择和插入、群公告（群主能看到「编辑」）、图片/文件/链接页、图片预览、群资料页、个人页，以及通话页的按钮行。
  - iPhone：检查了滑动回复、表情面板与键盘互切、「+」面板、群公告（普通成员看不到「编辑」）、图片/文件/链接页、群资料页、个人页。
  - 小米上点通话页的麦克风按钮时，系统弹出了通知权限请求。按规则这由用户决定，所以没有点选，而是强行结束了 App。因此麦克风「已静音」的状态切换只由单元测试覆盖，没有在真机上看到。

### 第二轮：对修复改动的 code review + simplify（2026-12-13）

逐条核实后，按用户要求改了 4 项：
- **气泡尾巴的颜色**：`BubbleBackground.tsx` 不再自己手写一遍气泡底边的公式，改为取 `layerGeometry(...).fraction`，和渐变层用同一份计算。`visibleBottom` 不再导出。
- **滑动状态只存一份**：`MessageGestureTargets` 删掉了私有的 `activeSwipe`。`getActiveSwipe()` 改为从 keyed store `swiped` 读取，避免两份状态不一致。
- **`ProtectedMedia.tsx:70`**：判断是否显示转圈时改用 `hasThumbnail(media)`，和是否加载预览用同一个条件。HEAD 里就有这处不一致，这次顺带修了。
- **`CallMediaRow` 的测试**：`CallPresentation.ui.test.tsx` 新增一个测试，直接渲染真实组件，检查按钮文字、选中状态和点击回调。

没有改的：
- 群「不可用」状态的判断有两份；`dropPreparedChat` 调了两次 `getRootState()`。这两项可改可不改。
- 会话 key 和「是否已登录」的判断要统一成一个写法；`PersonScreen` 等页面的缓存读取、在服务器历史里找消息、`messaging.reset()` 改为整体重建，这几项都是跨很多文件的重构，超出这次范围。
- `usePanelSlot` 的 `drawnRef`：建议改为和 `setDrawn` 同步写入，但这会改变写入时机，有引入新问题的风险，所以不改。

验证结果：
- 自动测试：库 554、im-ui 593（多了上面新增的 1 个）、App 951，全部通过。tsc、eslint 通过，lib 已重新编译。
- 真机（正式包）：小米和 iPhone 上，连续滑动回复两条消息，都正常。
- App 目前关闭了渐变气泡（`SENT_GRADIENT_ENABLED = false`），所以尾巴颜色的改动在真机上看不到，只由库的渐变测试覆盖。

