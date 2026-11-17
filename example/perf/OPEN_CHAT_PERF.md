# 打开会话耗时测试说明（Android release）

问题：在会话列表点击一个有历史消息的会话，到聊天页可用，大约需要 0.6 秒。
本分支（`perf/open-chat-timing`）做了两件事：

1. **加打点**：从点击开始，按阶段打印耗时，release 包里也会输出。
2. **加可切换的优化**：在会话列表左下角放了一个小面板，运行时就能切换"聊天组件何时挂载"和"转场动画类型"，一个 release 包就能对比所有组合。

测完后请把结果填进 [`open-chat-results.md`](open-chat-results.md)，提交并推送，我再根据数据决定下一步改哪里。

---

## 一、本次改动（只改了 example，没改库 `src/`）

| 文件 | 改动 |
|---|---|
| `components/chat-list/openChatPerf.ts` | 新增。打点工具、卡帧检测、挂载时机和转场动画的运行时开关 |
| `components/chat-list/OpenChatPerfPanel.tsx` | 新增。会话列表左下角的切换面板 |
| `components/chat-list/ChatListScreen.tsx` | 点击会话时开始计时；挂上面板 |
| `components/chat-list/ChatScreen.tsx` | 各阶段打点；按挂载模式延后挂载 `<Chat>`；`renderInputToolbar` 和 `renderChatEmpty` 改成稳定引用（以前是内联函数，机器人和频道会话里 `Chat` 的 memo 每次都失效） |
| `components/chat-list/store.ts` | `chatStore.open()` 由两次 `setState` 合并为一次；未读数本来就是 0 时不再生成新的 dialog 对象（避免进入时多渲染一轮） |
| `app/_layout.tsx`、`app/chats/_layout.tsx` | 聊天页的推入动画改为读取面板里的设置 |

测完以后，把 `openChatPerf.ts` 里的 `ENABLED` 改成 `false`，就能关掉日志和面板。

## 二、打 release 包

示例 app 用的是库编译后的 `lib/`，所以第一次要先构建库：

```bash
yarn install && yarn build
```

```bash
cd example && yarn install && npx expo prebuild --platform android
```

```bash
cd example/android && ./gradlew app:assembleRelease -PreactNativeArchitectures=arm64-v8a
```

```bash
adb install -r example/android/app/build/outputs/apk/release/app-release.apk
```

## 三、抓日志

```bash
adb logcat -c
```

```bash
adb logcat -s ReactNativeJS:V | grep open-chat | tee open-chat.log
```

每打开一次会话，就会输出一组以 `tap` 开头、以 `watch end` 结尾的日志（点击后会观察 2 秒）。

## 四、面板怎么用

会话列表左下角有两个按钮，点一下切换到下一个值。**每次冷启动 app 都会回到默认值**，所以每组测试前先确认按钮上显示的值。

- **`mount:` 聊天组件何时挂载**
  - `nextFrame`（默认，本次的优化）：第一帧只渲染头部和背景，让原生转场马上开始；下一帧再挂载 `<Chat>`，在页面滑入过程中渲染。
  - `immediate`（原来的行为，作为基准）：第一帧就渲染整个 `<Chat>`。
  - `afterTransition`：等转场动画结束再挂载 `<Chat>`（最多等 700ms）。动画最流畅，但消息会在动画结束后才出现。
- **`anim:` 推入动画**
  - `default`（默认）：Android 系统默认的推入动画。
  - `slide_from_right`、`fade`、`none`：对比用。`none` 可以看出去掉动画后，纯渲染要多久。

每次 `tap` 那一行会带上当时的设置，例如 `mount=nextFrame anim=default`，方便对照。

## 五、时间节点说明

每行的格式是 `[open-chat] <阶段> +<距点击的毫秒数> [附加信息]`。

| 阶段（日志原文） | 含义 | 看什么 |
|---|---|---|
| `tap` | 手指抬起、触发会话行 `onPress`，计时从这里开始（+0） | 带上当时的会话 id 和面板设置 |
| `ChatScreen first render` | 聊天页组件第一次执行渲染函数 | **离 tap 越近越好**。如果超过 50ms，说明点击和导航之间被卡住了（会话列表、路由本身） |
| `ChatScreen commit (layout effect)` | 第一次渲染的结果已经提交（React commit 完成） | 和上一行的差值，就是首次渲染要做多少 JS 工作。`immediate` 模式下这段会明显更长 |
| `ChatScreen effects (passive)` | 首次提交后的 `useEffect` 开始执行 | 一般紧跟上一行 |
| `ChatScreen onLayout` / `→ next frame` | 原生层已经把页面布局出来（页面已在屏幕上，或者正在滑入） | 用户开始"看到页面"的大致时间点 |
| `transition start` | 原生推入动画开始 | 可能不出现（动画在监听注册前就已开始），不影响分析 |
| `Chat mount start` | `<Chat>` 第一次渲染，带 `mode=` | `nextFrame` 下应比 `first render` 晚约一帧；`afterTransition` 下应接近 `transition end` |
| `list onLayout` / `→ next frame` | 消息列表（LegendList）完成首次布局 | 消息区域开始有内容的时间 |
| `list content size #1…#8` | 列表内容高度每变一次就打一行，带 `h=` 高度 | **只有 1–2 行说明首次布局一次到位**；行数多、高度一直在变，说明列表按预估高度摆放后又反复修正 |
| `transition end` | 原生推入动画结束 | `tap → transition end` 就是转场的总时长 |
| `long frame <N>ms` | 点击后 2 秒内，JS 线程有一帧超过 34ms 没响应 | 出现在转场期间、数值大，就是 JS 卡住了。可以和前后的阶段对照，判断是谁造成的 |
| `watch end` | 2 秒观察结束 | 一组日志结束 |

**主要关注这三个数字：**

1. **点击响应**：`tap → ChatScreen onLayout`，页面多久开始出现。
2. **内容就绪**：`tap → 最后一行 list content size`，消息多久摆放到位。
3. **转场总时长**：`tap → transition end`。

另外记下每组日志里**最大的 `long frame`**。

## 六、测试矩阵

每个格子打开同一个会话 **4 次**：第 1 次是冷加载（图片、字体首次加载），单独记；后 3 次取平均或中位数。每次打开后按返回键回到列表，等 2 秒（`watch end` 出现）再点下一次。

会话选择（覆盖不同的消息类型）：

| 会话 | 内容 |
|---|---|
| **Noah Brown** | 1 条纯文字（几乎只有页面本身的开销） |
| **Max Ivanov** | 6 条文字 + 1 个链接预览图 |
| **Anna Petrova** | 9 条，含语音、图片、位置（语音挂载时会下载并解码） |
| **Emma Wilson** | 含一条圆形视频消息（挂载时会创建视频播放器） |
| **AI Assistant** | 机器人会话（验证 render 函数改成稳定引用的效果） |

测试分两轮：

- **第一轮（挂载时机）**：`anim: default` 不变，5 个会话 × `immediate` / `nextFrame` / `afterTransition`。
- **第二轮（转场动画）**：用第一轮体感最好的挂载模式，只测 **Max Ivanov** 和 **Anna Petrova**，切换 `default` / `slide_from_right` / `fade` / `none`。

除了数字，也请记一下**主观感受**：点击后是不是立刻有反应、滑入时卡不卡、消息是不是"啪"一下才出来。

## 七、怎么回复

1. 把结果填进 [`open-chat-results.md`](open-chat-results.md)。
2. 原始日志放在 `example/perf/logs/` 下，每轮一个文件即可，例如 `round1.log`、`round2.log`。
3. 提交并推送到 `perf/open-chat-timing` 分支，告诉我一声。
