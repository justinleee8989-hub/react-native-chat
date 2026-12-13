# 全部未提交改动：code review + simplify（2026-12-13）

范围：`git diff HEAD` 加上未跟踪的新文件，共 214 个已改文件（新增约 5,700 行、删除约 1,600 行）和 36 个新文件。

不审查的：
- `config.ts`、`config.test.mjs`、`useCallConnection.ts`、`yarn.lock`、`docs/**`；
- `CODE_REVIEW_UNCOMMITTED_2026-12-13.md` 里已定为「有意为之」或已修过的项。

方法：分 6 个模块并行审查，每个模块都做 code review（找 bug）和 simplify（质量）两遍。审查结果由我逐条回到代码里核实。下文标「已核实」的，是我读过代码、确认逻辑成立的；标「未核实」的，是审查给出、我还没有亲自确认的。

**只报告，没有改任何代码。**

## 一、需要修的问题（按优先级排列）

### 断网和数据相关

1. **编辑资料：SDK 读取失败时，个人简介、生日、性别一起丢掉**（`profile/SettingsScreen.tsx:123-146`，已核实）
   - 原因：`extraRead.then(...)` 写在 `await Promise.all([profile.self(), profile.blacklist()])` 之后，SDK 一抛错，chat server 已经拿到的结果就没人接了。
   - 后果：页面没有本地缓存时，简介等字段一直为空；chat server 也失败时，`extraFailed` 停在 false，提示文字显示错误。
   - 修法：和 `withEmail` 一样，在 `await` 之前就挂上 `.then`。

2. **编辑资料：刚输入的昵称会被冲掉**（`SettingsScreen.tsx:97-101`，已核实）
   - 原因：有缓存时页面立刻可以编辑，但 SDK 读回后 `showUser` 会无条件 `setNickname` 和 `setFaceURL`。
   - 修法：照 `showExtra` 的写法，只有当前值还等于上次显示的值时才覆盖。

3. **切换账号后，「[有人@我]」带到了另一个账号**（`application/store.ts` 的 `leave()`，已核实）
   - 原因：`mentioned` 只在 `login()` 里清空，`leave()` 的 patch 没有清。群会话 ID `sg_<groupID>` 对两个账号是同一个。
   - 修法：在 `leave()` 的 patch 里加上 `mentioned: undefined`。

4. **切回原账号后，人员页和已读名单页的缓存可能被覆盖**（`shared/remembered.ts:118` 的 `rememberedByKey.own()`，已核实）
   - 原因：换 owner 时只清了内存，没有重置 `reading`，也没有清 `saveTimer`。
   - 场景：从 A 切到 B，B 写过一次缓存，再切回 A。这时 `load(A)` 认为 A 已经读过，直接返回空；A 的下一次 `set` 会用只剩一条的内存值覆盖设备上 A 的整份缓存。
   - 修法：`own()` 换 owner 时，把 `reading` 设为 undefined，并 `clearTimeout(saveTimer)`。

5. **通讯录：断网冷启动时，「新的朋友」和群通知数可能被写成 0**（`contacts/ContactsScreen.tsx:77,94`，已核实）
   - 原因：`remember()` 在 `latest.current` 为空时会补默认值 0；设备缓存晚一步读回时执行 `{ ...value, ...latest.current }`，默认值盖掉了真实值，再被写回设备。
   - 修法：读回时只保留 `came` 里真正从 SDK 或服务器拿到的字段。

6. **断网时，原图会把缩略图从缓存里挤掉**（`infrastructure/e2ee/attachment.native.ts:289`，已核实写入逻辑，淘汰效果未实测）
   - 原因：8 MB 以内的原图也写进预览缓存，和缩略图共用 64 MB 上限，按写入时间先进先出。
   - 后果：看过大约 8 张大图后，缩略图全被删掉，断网时聊天里的图片变成空白。
   - 修法：原图单独放一个目录、设单独的上限，或者淘汰时先删原图。

7. **回到前台时，标记已读失败会弹出错误横幅**（`application/store.ts:388`，已核实新增的调用，断网时是否真的弹横幅未实测）
   - 原因：恢复会话时新增了 `readActive`，它的错误一路传到 `.catch(reportError)`。同一个文件里收消息时调的 `client.read` 走的是 `reportSyncError`。
   - 修法：这里给 `readActive` 加 `.catch(reportSyncError)`。

### 列表和消息显示

8. **时间标签可能画在错误的位置**（`ProductMessage/MessageRow.tsx:45` 配合 `src/MessagesContainer/rowStore.ts:24`，已核实）
   - 原因：两条消息之间的时间改为由较旧的那一行来画，内容是下一条（较新消息）的时间。但行是否重画只看 `neighbourSignature`，里面不含时间。
   - 场景：重连后补进一条消息，插到两条消息中间。较旧那一行不会重画，仍然显示原来下一条的时间，于是同一个时间显示两次，或者位置不对。
   - 以前标签显示的是本行自己的时间，最多只是该不该显示判断错；现在连显示的内容都可能是错的。
   - 修法：在 `useChatRows` 里算好每行的 boundary，写进消息对象（像 `imHistoryStart` 那样）。消息对象的值变了，行就会重画。

9. **打开阶段的列表重启，会冲掉「跳到某条消息」的定位**（`src/MessagesContainer/useMessageRows.tsx:96`，已核实）
   - 原因：只有拖动列表会结束打开阶段（`endOpening`），程序调用 `scrollToMessage` 不会。
   - 场景：从搜索结果进入聊天，并定位到一条较早的消息。如果 1.5 秒内更早的历史从上方加载进来，列表重启，回到最新消息。
   - 修法：`isLocatingMessage` 为 true 时，也调用 `endOpening`。

10. **列表重启后，入场动画状态没有复位**（`useListMetrics.ts` 的 `isLayoutAnimated` 和 `isFollowAnimated`，已核实，概率中等）
    - 后果：重启如果发生在打开后 0.5 到 1.5 秒之间，新列表第一次布局就带着动画，估算高度的修正会像「消息滑入」一样播放出来。
    - 修法：`listKey` 变化时，把这两个状态一起复位。

11. **列表重启后，渐变气泡收不到新位置**（`src/MessagesContainer/useCellLayouts.ts:22`，已核实）
    - 原因：`entry.unsubscribe` 已经有值，`subscribeCell` 不会订阅新列表的 `listState`。
    - App 目前关闭了渐变（`SENT_GRADIENT_ENABLED = false`），所以看不到，但作为库的功能是错的。
    - 修法：`listKey` 变化时，退订所有条目，再重新订阅。

12. **快速在键盘和表情面板之间来回切换时，可能提前解冻，界面跳一下**（`src/components/chatKeyboard.ts:316,340`，已核实）
    - 原因：`replaceKeyboard` 和 `replacePanel` 的兜底计时器，以及 SETTLE 回调里的 `endTrade`，都没有检查自己是不是上一轮留下的。
    - 场景：键盘 → 表情 → 输入框 → 表情，1 秒内完成。第一轮的计时器会对第二轮的 hold 调用 `thaw()`。
    - 修法：每次 hold 和 rise 时递增一个 generation，在计时器和 `endTrade` 里比对。

13. **「图片、文件与链接」页面的「图片」页可能显示为空**（`messages/ConversationAssetsScreen.tsx:89`，已核实）
    - 原因：自动续读的循环只要遇到某一页里有任何一种素材就停下，不看当前标签页。
    - 场景：最近 50 条消息里只有一条链接，「图片」页就显示「没有图片」。
    - 修法：改为当前标签页（`tab`）有内容时才停。

### 较轻的问题

14. 「正在输入」的基准是在「停止输入」时记下的。如果停止状态晚于消息到达，提示要多留 2 秒（`ComposerEnhancements.tsx:212`，已核实，触发概率低）。修法：改在「开始输入」时记基准。
15. 隐藏了在线状态的用户，或者断网时，`useLastSeen` 会一直返回 null，聊天标题下一直空着一行（`application/last-seen.ts:44`，已核实）。修法：请求完成但没有结果时，返回 undefined。
16. 已读名单页一旦显示过缓存结果，之后任何刷新失败都没有提示（`MessageReadersScreen.tsx:93`，已核实）。修法：只隐藏断网造成的错误。
17. 群公告页判断能否编辑，是在前 30 个成员里找自己（`groups/GroupAnnouncementScreen.tsx:50`，已核实）。OpenIM 通常把群主和管理员排在前面，实际很难触发；为了和管理页一致，可以改用 `directory.member(groupID, selfID)`。
18. 会话列表 `rowCache` 在 `useMemo` 里读写 `ref.current`（`conversations/ChatListScreen.tsx:129`，已核实），违反 AGENTS.md 里「render 时不读 `ref.current`」的规则，React Compiler 可能因此跳过整个组件。修法：改用 `useState(() => new WeakMap())`。
19. 组件超过约 300 行，违反 AGENTS.md 的规定：`SettingsScreen` 约 352 行、`ContactsScreen` 322 行（已核实）。修法：把加载和缓存逻辑抽成 hook。
20. 新导出的公共 API `useChatKeyboard` 和 `ChatKeyboard`，README 和 llms.txt 都没有写（已核实）。
21. 文档注释放错了位置（已核实）：
    - `calls/server-controller.ts:215`：`leave` 的注释挂到了 `hungUp` 上；
    - `plugins/withSystemBarsFollowNightMode.cjs`：生成的 `MainActivity` 里，`getMainComponentName` 的注释挂到了新方法上。

以下几条只有审查结论，我没有亲自核实：
- `ProductPickerModal` 的返回键在 Android 上要多按一次；
- 视频在开始播放前暂停，转圈不消失；
- `useScrollContentHeight` 在 Android 上可能拿到旧的内容高度；
- 原生录音停止时没有超时，卡住后就再也录不了；
- `useKeyboardSpace` 的初始值是 0；
- 收藏失败时 `dismissError` 可能误清别处的错误；
- 搜索页点「取消」后，旧结果还留在页面上；
- 通话记录重试时没有检查 `current()`；
- `ProductChatRow` 的占位条会盖住「有人@我」；
- `DevicesScreen` 和 `StorageScreen` 会写入空缓存；
- `useConnectionNotice` 的 `everConnected` 在切换账号后不复位。

这几条都需要先在真机上确认。

## 二、simplify 建议

- **复用**
  - `ProtectedImagePreview` 和聊天图片格子各写了一遍原图解密和出错处理，格子可以直接用 `ProtectedImagePreview`。
  - `server-controller.ts` 里「加一条通话结果并截断」写了两遍。
  - `DesktopNavigation` 里 `dropPreparedChat` 和 `reset` 是同一个 RESET 派发。
  - 公告页和会话设置页各读一遍群信息再写缓存，可以抽成 `readGroup()`。
  - 已读名单页、人员页手写的缓存加载，可以给 `useRememberedLoad` 加一个按 key 读取的版本。
- **效率**
  - 列表每次按下，包括开始滚动，都会在 UI 线程测量所有行（`listMessageGestures.tsx:298`）。可以等长按成立后再测量。
  - `presentation.ts` 的 `formatter()` 每次调用都执行 `JSON.stringify(options)`，而它在每行渲染时都会调用。
  - 已读数每变一次，就整份加密重写一次首页快照（`home-persistence.ts:29`）。
  - 设备目录内容没变时，也会每次重新加密写盘。
  - `latestIncoming` 每次都遍历全部消息，用 `find` 找到第一条就可以停。
  - iOS 上 `resizeComposer` 仍在调用，输入框每换一行，整个工具栏都重渲染一次。
  - 设置页每次刷新都调 `profile.self`，多一次 SDK 往返。
- **简化**
  - 输入框里「正在保存编辑」的状态，App 和库各维护一份。
  - `useKeyboardSpace` 又注册了一个 `keyboardDidShow` 监听，`usePanelSlot` 里已经有一个。
  - `FriendRequestsScreen` 和 `PersonScreen` 里的 `came`、`arrived` 两个 ref 是多余的。
  - 黑名单人数和黑名单列表是同一份数据的两份缓存。
  - `ProductFile.tsx:402` 重复计算了 `color`。
  - `managesGroup` 只用了一次，可以内联。
  - `SWIPE_REPLY_THRESHOLD` 的转出口没有人用。
  - `chatKeyboard` 的依赖数组可以写成 `[]`。
- **死翻译 key**：中英文两边都没有引用，可以一起删掉（已核实）：
  - `history.messageGone`
  - `assets.pageChangedReopen`
  - `e2ee.myOn`
  - `settings.dndOn`
  - `settings.dndOff`
- **层次**：通讯录和群列表现在把 SDK 自己的数据也存到了设备上，这和 `remembered.ts` 文档里「只存 chat server 的数据」不符。要么改代码，要么更新文档。

## 三、审查认为没有问题的部分

- i18n：中英文各 1254 个 key，完全对应。
- 两个 Expo 插件和它们的测试。
- `linkParser`，以及标签稳定化。
- Kotlin 的缓冲区改动。
- 资源分页器、`useMessageExtras` 的并行读取。
- 已读和输入状态的订阅隔离。
- 断网时，聊天页靠 `HISTORY_WAIT` 兜底，照样能打开。

## 修复记录（2026-12-13，第 1–13 条）

1. **`SettingsScreen.tsx`：简介、生日、性别不再被 SDK 失败带丢**。chat server 的读取改为在 `await` SDK 之前就挂上处理，`extraFailed` 只由 chat server 的结果决定。
2. **`SettingsScreen.tsx`：昵称和头像不再被晚到的数据冲掉**。新增 `shownUser`（和 `shownExtra` 同样的做法），只有字段仍是上次显示的值时，才用新读到的值覆盖。
3. **`store.ts` 的 `leave()`**：`mentioned` 清空。
4. **`remembered.ts` 的 `rememberedByKey`**：
   - 换 owner 时，同时重置 `reading` 并清掉待写入的 `saveTimer`；
   - 读取设备缓存时，如果中途已换成别的账号，这次读到的内容丢弃，不写入内存。
   - 新增 2 个测试。
5. **`ContactsScreen.tsx`**：设备缓存读回时，只保留 `came` 里真正从 SDK 或服务器拿到的字段，默认的 0 和空列表不再盖掉存下来的值。
6. **图片原图单独缓存**：
   - 原图放进单独的目录 `xim-e2ee-originals`，上限 64 MB；缩略图和视频封面仍在 `xim-e2ee-previews`，上限也是 64 MB。
   - `temporary-media.native.ts` 改为按种类分别计数和淘汰；退出登录时两个目录都清空。
   - 只改了原生端，Web 端本来就不缓存原图。
7. **`store.ts` 恢复会话**：`readActive` 失败时改走 `reportSyncError`，不再弹错误横幅。历史读取失败仍按原来的方式报错。
8. **`useChatRows.tsx`**：
   - 每行带上 `imNewer`，记录较新一条消息的 ID 和时间。中间插入了消息，或者较新那条拿到了服务器时间，这一行就会重画。
   - `MessageRow` 的计算方式不变。新增 1 个测试。
9. **`useMessageRows.tsx`**：
   - 定位消息期间（`isLocatingMessage`），上方来的历史不再让列表重启；
   - 列表已有消息时，开始定位就结束打开阶段，和拖动列表的效果一样。
   - 新增测试。
10. **`useListMetrics.ts` 和 `index.tsx`**：列表重启时（`listKey` 变化），在渲染阶段把 `isLayoutAnimated` 和 `isFollowAnimated` 复位，重启后的列表要重新等 500 ms 稳定。新增测试。
11. **`useCellLayouts.ts`**：新增 `relistenCells`。`listKey` 变化后，每一行退订旧列表，改为订阅新列表的位置。
12. **`chatKeyboard.ts`**：
    - hold 和 rise 的兜底计时器共用一个轮次计数 `turns`，有更新的一轮之后，旧计时器就不再起作用；
    - 面板高度动画被打断时（`finished` 为 false），不再调用 `endTrade`。
    - 新增测试，并确认去掉这次修复后测试会失败。
13. **`ConversationAssetsScreen.tsx`**：自动续读改为当前标签页有内容才停止，当前标签页记在 `shownTab` ref 里，在切换标签的回调中更新。新增测试。

**自动测试**
- 库 555 个、im-ui 595 个、App 953 个，全部通过；
- tsc 通过，lib 已重新编译。

**eslint**：这次改动的文件没有错误。另有 4 个文件报错，都不在第 1–13 条的范围里，这次没有改：
- `group-keys.ts`、`native-media-lease.ts`、`ProductInputToolbar.web.ui.test.tsx`：缩进问题，可以 `--fix` 自动修；
- `ProductPage.tsx:147`：`useEffectEvent` 返回的函数被直接传给了 `BackHandler`，违反 react-hooks 规则，改成 `() => backKey()` 即可。

真机验证（正式包，小米 `xim-clean-fix13` / iPhone Release）：

- 聊天页时间标签正常（两台都验了）。
- 键盘和表情面板快速来回切换多次，最后状态正常：面板或键盘在下面，输入框紧贴在上方，列表停在最新消息（两台都验了）。
- 「图片、文件与链接」页：「图片」页能显示图片；点「查看原消息」跳回聊天后，列表停在那条图片消息，等 4–5 秒也没有跳回最新消息（两台都验了）。
- 断网测试（小米）：
  - 从后台切回聊天页，消息正常显示，标题显示「未连接」，没有弹错误横幅；
  - 编辑资料页显示缓存的资料，可以编辑，没有误报读取失败。
- 恢复网络后（小米）：刚输入的昵称「noxzz」没有被随后到达的数据冲掉。退出时没保存，昵称仍是 nox。
- 通讯录页显示正常（小米）。
- 没在真机上验证，只有单元测试或代码层面的保证：
  - 第 3 条：要两个账号同时在一个群里才能测；
  - 第 4、5 条的竞争时序；
  - 第 6 条：要看过约 8 张大图之后再断网，才能看出效果；
  - 第 11 条：App 目前关了渐变。
