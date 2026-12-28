# 前端安全修复真机测试（2026-12-26）

对应 `FRONTEND_SECURITY_REVIEW_2026-12-24.md` 的修复，三个仓库都在 `security` 分支（未推送）。

## 测试环境

- 服务端：本地 docker 栈（`IM/local-deploy`），server、chat 换成 security 分支构建的镜像 `local/xim-sec-server:sec1`、`local/xim-sec-chat:sec1`，叠加 `compose.security-local.yaml`（设了 `DEPLOY_ENV=test`）。测完已换回原来的镜像（push7 / push6）。
- 小米 729eb7b6：release 包 `com.anonymous.example.sec`，用一次性测试密钥签名，通过 adb reverse 连本机。
- iPhone 15：release 包 `com.forgelab.ximqa.local`（XIM本地），覆盖安装在原来的本地测试包上，局域网连本机。
- 测试账号：新注册的 sec-a-1226 / sec-b-1226 / sec-c-1226（@example.com），iPhone 上是原有的 alice。
- 脚本、截图、构建日志在 `.artifacts/security-test-20261226/`。

## 结果

| 项目 | 设备 / 方式 | 结果 |
|---|---|---|
| 覆盖安装后已保存的登录迁移到加密存储，仍保持登录、历史还在 | iPhone | 通过 |
| 登录锁：连续输错 5 次后返回 20222，正确密码也被拒；同一 IP 的其他账号不受影响 | 接口 | 通过 |
| 登录锁提示「密码输错次数过多，请 N 分钟后再试」 | 小米 | 通过 |
| 用户搜索：部分 ID 搜不到，完整 ID 能搜到；结果不含手机号、邮箱等私有字段；正则字符按字面匹配 | 接口 + 小米 | 通过 |
| `/friend/search` 不能读别人的好友列表 | 接口 | 通过 |
| 上传：超过 512 MiB 在 initiate 就被拒；小文件 initiate → 上传 → complete 正常 | 接口 | 通过 |
| 群密钥：不带 keyCommitment 的写入被拒；新建群的密钥在服务端存了 32 字节承诺 | 接口 + 数据库 | 通过 |
| 建群、群消息加解密（客户端校验承诺） | 小米发，iPhone 收 | 通过 |
| 一对一加密消息 | 小米发，iPhone 收 | 通过 |
| 联系人重置安全信息后：聊天顶部提示「对方的安全码已变化，请重新核对」；核对过的联系人显示红色「接受新的安全码」和说明；接受后提示消失、变回未核对 | 小米重置，iPhone 查看 | 通过 |
| 重置后对方用新密钥发的群消息能解密（新密钥承诺校验通过） | iPhone | 通过 |
| `xim:///chats/people/<ID>` 打开对方资料；`/explore`、`/modal` 在 release 里跳回首页 | 小米 | 通过 |
| 隐私屏幕（Android）：打开后窗口带 FLAG_SECURE，截屏失败；重启后保持；关闭后恢复 | 小米 | 通过 |
| 隐私屏幕（iOS）：App 切换器里只显示空白遮罩 | iPhone | 通过 |
| 密码锁：5 次输错等 30 秒，强制停止再打开仍在等待；第 6 次 60 秒，第 7 次显示「2 分钟」；等待期间按键无效；到时间后正确密码能解锁 | 小米 | 通过 |
| release 检查脚本：对这个本地 QA 包报出「网络安全配置」和「本地地址」 | 脚本 | 通过（符合预期） |
| SDK 日志：logcat 里没有 App 的 token 或消息内容；SDK 配置 `logLevel: 1`、不输出到 stdout | 小米 | 通过 |

## Mac 桌面版（登录之后）

security 分支导出的 Web 包经 `desktop/stage.cjs` 打包（CSP 来自 `ximConnect`），签名版能启动到登录页；之后为了能用 CDP 操作，把同一份 resources 用 Electron 45.8.2 直接运行（CSP 同样由 `protocol.cjs` 下发，只是没有 fuse 和 asar 校验）。页面里监听了 `securitypolicyviolation`，同时检查了 Electron 日志。

加密媒体只接受 https 地址，所以这一轮在本机加了一层自签名 TLS（API 57744、MinIO 57746，只为这次测试），桌面包用这两个地址构建。

| 项目 | 结果 |
|---|---|
| 登录 sec-b（第一次在客户端登录：生成账号密钥，「设备与恢复码」显示本设备已确认） | 通过 |
| 桌面发文字，小米收到并解密；小米回复，桌面收到 | 通过 |
| 桌面发图片（上传到 https MinIO），小米显示已读；桌面重新加载后点开大图正常 | 通过 |
| 桌面发 .txt 文件，点开后下载、解密并用「文本编辑」打开 | 通过 |
| 桌面发 .sh 文件（不在白名单），点开后只在 Finder 里显示，没有执行 | 通过 |
| 小米发起音视频通话，桌面接听，连上 LiveKit，计时正常，挂断后显示「音视频通话 00:23」（Mac mini 没有麦克风，桌面只能收） | 通过 |
| 整个过程 CSP 违规 0 次，日志里没有 `Refused to` | 通过 |

收到的图片在桌面一直显示重试：一开始我以为是测试环境问题，后来确认是 bug，见下一节。

## 收到的图片、视频不显示（bug，已修）

现象：本地服务器（http）上，桌面收到的图片一直是重试图标；手机收到的视频点开显示「文件暂时无法打开，请重试」。

原因：附件地址是发送方按自己的 API 地址拼出来的（例如 `http://127.0.0.1:10002/object/...`）。加密媒体有两处只接受 https：`media-command.ts`（桌面/Web 播放器）和 `media-object-access.ts`（Web 和手机的视频、语音都用）。所以只要服务器走 http，桌面上收到的图片、视频，以及手机上收到的视频、语音都打不开。手机上的图片是整个下载的，不经过这条检查，所以手机上图片能显示。这条规则从 main 的第一个 E2EE 提交（`ea32345`）起就在，不是这次安全修复引入的。

修复（commit `d23a985`）：只有 App 自己配置的 API 是 http 时，才接受 http 附件地址；API 是 https 的包（正式包）照旧只接受 https。

验证：
- 桌面（API 用 http，和本地服务器一致）：小米发来的图片自动显示，点开大图正常；小米发来的视频显示封面并能播放。
- 小米（重新打包安装）：桌面发来的视频，修复前提示「文件暂时无法打开」，修复后能正常加载播放。
- 单元测试：http 只在 API 是 http 时放行；OpenIM 全部测试 983 个通过。
- iPhone（已装修复后的包）：没能验证。小米和桌面在本机都用 `127.0.0.1` 连服务器，发出的附件地址也是 `127.0.0.1`；iPhone 通过局域网连，对它来说 `127.0.0.1` 是手机自己，所以视频仍显示重试。这是本地测试环境的问题；正式服务器所有客户端地址相同，不会这样。iPhone 用的是和小米同一份 JS 代码。

## 测试中发现并修掉的

- 第一次打的桌面包缺少 `xim-e2ee/v9`（worktree 里没生成这些文件），App 能登录，但一直停在「正在准备本设备…」，没有任何错误提示（keys-worker 404，Electron 报成 COEP 拦截）。现在 `desktop/stage.cjs` 发现 Web 包里缺 E2EE 文件就拒绝打包（commit `27cf634`）。
- release 检查脚本在 Hermes 字节码里找不到「明文 http 服务器」：Hermes 的字符串表会共用前缀，网址前面可能紧跟别的字母，正则里的 `\b` 就匹配不上。已去掉（commit `063bb7f`）。

## 补测（之前没测到的几项）

| 项目 | 方式 | 结果 |
|---|---|---|
| 推送：iPhone 的 App 在后台，小米发消息 | iPhone（security 镜像） | 通过：弹出「XIM 你有一条新消息」（第一档，通用文字） |
| chat 在 `DEPLOY_ENV` 为空时：配置了固定验证码就拒绝启动 | 本地容器（security chat 镜像，`DEPLOY_ENV=`） | 通过：chat-rpc 报「verifyCode superCode mode is only for test deployments」退出；用固定码注册失败 |
| 客户端连接发通知类消息（1400，会话类型 4） | 自己写的 websocket 客户端，以 sec-a 身份发给 sec-b | 通过：旧镜像 push7 接受（errCode 0），security 镜像拒绝（1002 NoPermission）；普通文字消息两边都正常 |
| 核对过的联系人重置安全信息后，新群密钥不发给他 | Alice（iPhone）核对 sec-e（桌面）→ sec-e 在桌面重置 → Alice 新建群（sec-a、sec-e）并发消息 | 通过：iPhone 提示「有成员的安全码已变化，暂时无法发送……」，消息发送失败；数据库里这个群的群密钥和分发记录都是 0 条 |
| iPhone 收图片、视频 | 桌面（API 用局域网地址）发给 Alice；本地栈临时让 MinIO 也监听局域网 | 通过：图片和视频封面自动显示，视频能播放 |

说明：本地栈的 MinIO 平时只监听 127.0.0.1，发出去的对象地址也是 127.0.0.1，所以 iPhone 在本地栈上本来就下载不了任何附件。补测时临时加了 `.artifacts/security-test-20261226/compose.lan-media.yaml`，测完已去掉。

## 仍没有测到的

- SDK 自己写在手机里的日志文件：已在 iPhone 开发签名包上验证，见下文“低-7”。
- Windows 桌面版：按要求没测。

## 剩下的四个小项（2026-12-26 晚）

| 项目 | 处理 | 验证 |
|---|---|---|
| 服务-低-4：正式包带 TURN 中继账号 | `check-android-signing.mjs` 发现 bundle 里有 `turn:`/`turns:` 加主机名或 IP 就拒绝（SDP 解析库自带的 `turns:` 字符串不算）。目前这个设置只在 main 的未提交改动里，security 分支没有 | 单元测试 7/7；真实 APK 没有误报 |
| 低-8：Windows safeStorage 只有 DPAPI | 写进 `example/desktop/README.md`：同一 Windows 用户下的任何程序都能解出设备密钥；以后可选 TPM 包装或应用锁密码 | 文档 |
| 低-1：bundle 里带着构建机路径 | 原因是 Babel 别名把 `@kesha-antonov/react-native-chat` 改写成本机绝对路径，Metro 又把 import 名字留在 bundle 里。改成在 `metro.config.js` 的 `resolveRequest` 里映射，import 名字保持包名 | 重新打的 Android 包和桌面 Web 包里 `/Volumes/` 都是 0 处（之前 Android 1 处）；小米上选文件并发送正常（就是原来带路径的那个 import），桌面版启动无 CSP 违规 |
| 加密媒体播放器 iframe 的 sandbox | **没法只改属性**：播放器要在自己的源里注册媒体 service worker，桌面上只接受 `app://xim` 的地址，所以必须同源，去掉 `allow-same-origin` 会让所有加密媒体放不了。真正隔离要把播放器放到另一个站点，是设计改动。现在在 `media-player.ts` 里写明它不是隔离边界、靠什么保证安全 | 只加注释，行为不变 |

OpenIM 测试 983 个通过，桌面测试 45 个通过。

## 低-4、低-6（2026-12-28）

审查报告原来把这两项定为可以接受、不修，这次按要求修了。

### 低-6：服务端只存密码的 bcrypt 值

- 问题：客户端发的是密码的 md5，服务端把它原样存进库，登录时直接比较字符串。数据库泄露后，库里的值不用破解就能直接登录，而且 md5 不加盐，容易反推出原密码。
- 修改（`chat` 仓库 security 分支 6603afd）：
  - 账号和管理员的密码在数据库层（新建、改密码、管理员更新）只写 `bcrypt(客户端发的值)`。
  - 登录、改密码核对当前密码、二步验证密码不能与登录密码相同、管理员登录和改密码，都用 bcrypt 比较。
  - 服务启动时，把还没转换的旧值原地转成 bcrypt。旧值本来就是客户端发的值，所以没有人的密码变化。
  - 管理员信息接口不再返回存储的密码；改之前返回的就是能直接登录的 md5。
- 客户端照旧发 md5，协议不变。只要不用专门的密码协议，网络上传的东西就和密码等价，这一点靠 HTTPS 保护。
- 验证：
  - 单元测试（`pkg/common/password`、登录锁测试）通过。
  - 本地 docker 栈换成 `local/xim-sec-chat:sec6` 后，库里 42 个账号和 1 个管理员都从旧格式转成了 bcrypt。
  - 接口检查 `password-hash-check.py` 13/13 通过：转换后的账号用对的密码能登录、错的被拒；改密码后新值是 bcrypt，旧密码被拒，新密码能登录，改回也正常；新注册的账号存的是 bcrypt 并能登录；默认管理员转换后能登录，信息接口不含密码。
  - 没有在手机上退出再用密码登录：加密账号的新登录要另一台设备批准。

### 低-4：显示的图片在内存里解密

- 现状核对：视频和语音本来就是边解密边播放，不落盘。明文写到磁盘的只有两类：图片、缩略图、视频封面（显示用），以及要交给系统或其他应用打开的文件。
- 修改（rnc-sec）：
  - `attachment.native.ts`：只用于显示的图片，用原生的 `openAttachmentRange` 每次 1 MiB 在内存里解密，以 `data:` 地址交给图片组件，明文不写文件。
  - 密文照旧缓存，再次显示不用联网；缓存的密文解不开时会删掉。
  - 只有 `useProtectedMedia`（显示）会传 `'show'`；保存、分享、用其他应用打开仍是临时明文文件，用完删除，启动时清空。
  - 超过 16 MiB 的原图也仍走临时文件，避免占用太多内存。
- 验证：
  - 新增单元测试 4 项：显示照片时不产生明文文件、密文会缓存；缩略图按 JPEG、使用缩略图密钥类型；导出照片和非图片文件仍走文件；缓存解不开时删除。
  - im-ui 705/705、test:openim 997/997。
  - 小米 release：自己发的照片缩略图和大图都正常。
  - iPhone release：图片缩略图、大图、视频封面正常，视频照常播放。iPhone 访问附件要临时把 MinIO 改成局域网地址，测完已恢复。
  - 小米打开收到的 txt 文件：照常解密并弹出系统的「打开方式」。
  - 小米 sec-b 聊天里那张桌面发来的图片一直显示重试：它的附件在 12-26 临时 TLS 地址（57746）上，那个地址已经关闭，和这次修改无关。
- 没有做：交给其他应用的文件一定要有明文文件，这是平台限制。

## 测试后现场

- 本地栈已换回原镜像；`compose.security-local.yaml` 留着，需要时叠加上去即可。
- 小米上留着 `com.anonymous.example.sec`（sec-a 登录，密码锁已关、隐私屏幕已关）。
- iPhone 的 XIM本地 现在是 security 分支的包，隐私屏幕开着（alice 账号），连的是已换回旧镜像的本地栈。
- 桌面测试：Electron 和本机 TLS 前置已停；测试用户数据「XIM Sec Test」移到了废纸篓；桌面包和 `compose.desktop-tls.yaml`、`tls/` 留在 `.artifacts/security-test-20261226/`。小米和桌面互发的测试消息留在 sec-a / sec-b 的会话里。
- 补测新增：本地测试账号 sec-e-1226（Alice 的好友），iPhone 上有测试群「Vk」（Alice、sec-a、sec-e），里面有一条发送失败的消息；Alice 已核对过 sec-e，现在会提示 sec-e 的安全码已变化。

## 低-6 手机端：重设密码后重新登录（2026-12-28，小米，本地栈 chat sec7）

**步骤与结果**
- 账号 sec-w-1228。用 app 同一个接口重设密码：`/account/code/send` 加 `/account/password/reset`，验证码用本地栈的测试万能码。添加账号页没有「忘记密码」，这个入口只在退出登录后的登录页上。新密码随机生成，存在 `.artifacts/security-test-20261226/sec-w-1228.pass`（600），没有写进文档或对话。
- 服务器存的是新的 bcrypt 哈希（`$2a$10$…`，60 位），`change_time` 已更新。错误密码登录返回 20001 PasswordError。
- 小米切到 sec-w 后提示「登录已失效，请重新登录」。
- 管理员把 sec-w 踢下线后（原因见下面的问题 1），app 退出登录并保留加密设备，回到登录页，邮箱已填好。用新密码登录不需要另一台设备批准，历史和新消息都能解密。在 phone-regress 发了一条，服务器存的是加密消息（版本 2）。
- 桌面上的 sec-w 也被踢下线了，需要用新密码重新登录。这一步没有做，因为不在密码框上做自动操作。

**发现的问题（已修，见下）**
1. **服务端：忘记密码重设后，旧的 IM 连接不会下线。** `ResetPassword`（chat-sec `internal/api/chat/chat.go`）只作废 chat 的登录凭据（`InvalidateToken`），没有像 `ChangePassword` 那样调 `ForceOffLine`。用户发现账号被盗、用「忘记密码」重设之后，偷走的会话仍能继续用 IM 收消息。这是 OpenIM chat 上游就有的行为。修法：`ResetPassword` 成功后同样 `ForceOffLine`。
2. **客户端：chat 凭据失效、IM 还连着时卡住。** 只显示「登录已失效，请重新登录」，不自动退出，所有消息都显示「这条消息暂时无法显示」。用户只能手动「退出登录」，而手动退出会删掉本机的加密设备，重新登录就要另一台设备批准。修法：chat 接口返回 20101 时，和 IM 被踢一样执行 `logout('session.expired', { keepEncryptionDevice: true })`。问题 1 修好后这种情况会少很多，但 chat 凭据单独过期时仍可能出现。

**修复（2026-12-28）**
- 问题 1（chat-sec，见提交）：`ResetPassword` 作废 chat 凭据后，用管理员凭据调 `ForceOffLine`，把该账号所有平台的 IM 会话踢下线。新增 `TestSignOutEndsTheUsersSessionsAsAdmin`。
- 问题 2（rnc-sec）：新增 `auth/chat-token.ts`。E2EE 请求和 `chatCall` 收到 1501–1507 时，带着被拒的凭据发出通知；当前登录的凭据被拒，就执行 `logout('session.expired', { keepEncryptionDevice: true })`。旧登录的凭据被拒不处理。新增两项测试；test:openim 1000/1000。
- 真机复测（本地栈 chat sec8，小米新包）：sec-w 登录状态下用同一个密码再重设一次，没有手动踢下线，小米自己回到登录页，邮箱已填好；用新密码登录不需要批准，消息正常解密。

**iPhone 复测（2026-12-28，最新包，含 7f15306）**
- 重设 Alice 的密码后，iPhone 自己回到登录页，邮箱已填好，没有删本机的加密设备。
- 用新密码重新登录成功，不需要旧设备批准；phone-regress 里被移出之前的群消息正常解密，输入框显示“你已不在群聊中”。
- 远程控制的教训：之前“一输入就卡死”不是安全输入框的问题，而是 runner 默认操作 `com.anonymous.example`。先发 `{"op":"target","bundle":"com.forgelab.ximqa.local"}`，再点密码框、`type`，就能正常输入。

**手机「显示恢复码」（lazyKeys 修复后）**
- 小米 sec-w：隐私与安全 → 设备与恢复码 → 备份恢复码 → 查看恢复码，恢复码正常显示（读界面文字确认，未截图）。

**桌面端 sec-w 重新登录（2026-12-28）**
- 用 Playwright 以开发模式启动同一份桌面资源（应用名改成 “XIM QA Driver”，钥匙串条目和数据目录都是新的），由程序从文件填入测试密码登录。
- 作为新设备，用小米的「核对」加 6 位验证码批准。
- 批准后 phone-regress 的历史全部解密（reg-m1…m4、reg-desktop-v2、low6-after-reset）。
- 桌面发出的 qa-driver-desktop-1228 在小米上正常解密；服务器上存的是 content_type 110、`e2ee:2` 的密文，没有明文。

**低-7：SDK 日志（2026-12-28，iPhone，ximqa.local，Alice 刚重新登录并同步过）**
- `client.ts` 的 `logLevel: 1` 在 openimsdk/tools 里对应 Panic 级别（0 Fatal、1 Panic、2 Error……6 DebugWithSQL），只有崩溃时才写日志。登录同步后 `Documents/openim/` 里只有 `OpenIM_v3_alice.db`，没有日志文件。
- 用 `devicectl` 拷出 App 里全部的日志类文件（`xim-callkit.log`、expo-updates 日志）和 SDK 数据库，只统计计数：
  - 六条已知明文（reg-m1…m4-xiaomi、step2-xm-reply、low6-after-reset）在三个文件里都是 0；
  - JWT 形状的字符串、imToken、chatToken、私钥、password、secret 也都是 0。
  - 阳性对照：同一数据库里搜得到 58 个 `"e2ee":2` 信封，群会话表里的消息都是 110 类型的密文。
- `xim-callkit.log` 是 12-24 一个诊断包留下的，只有静音、响铃、接听等状态和通话 ID 前缀；现在的源码里已经没有写它的代码。
- 结论：不需要改代码。拷出的文件已删除。

## 风格和架构审查后的改动：回归（2026-12-28 晚）

三个仓库按审查意见改完后，本地栈换成 chat sec9、server sec4，小米和 iPhone 装上新的测试包，桌面端用 QA 驱动程序加载新的暂存资源。
- **桌面保管进程**：
  - 桌面新建群 review-regress（sec-w + sec-a），保管进程通过新传入的 `fetch` 选项（Electron net.fetch）把 v1 副本发给两个成员。
  - 服务器上消息是 110 类型的密文；小米（同为 sec-w）能解密。
- **重设密码**：
  - 重设 sec-w 的密码后，小米和桌面都自己回到了登录页；桌面提示“这里的登录已退出”。
  - 用新密码重新登录，两边都不需要新设备批准，消息照常解密。
  - 库里所有账号的密码都是 bcrypt（`$2a$`，60 字符），其他格式的数量为 0。
- **被踢下线保留加密设备**（顺带修的原有 bug：`store.ts` 把 events.ts 传来的 `keepEncryptionDevice` 丢掉了）：
  - 用管理接口强制 Alice 下线后，iPhone 回到登录页。
  - 重新登录直接进入，不需要旧设备批准。
- **登录锁定**：charlie 连续 5 次密码错误后返回 20222，errDlt 为 `60`（客户端按纯秒数解析）。
- **桌面密码登录要在系统对话框里点「允许」**（中-2 的设计）。之前以为是“卡在正在连接”，其实是在等这个对话框。每次登录尝试都会排一个对话框，所以测试时一次只发起一次登录。

## 简化审查后的改动：回归（2026-12-29 凌晨）

三个仓库按简化审查改完（rnc-sec ca06bd7、chat-sec a73d930、open-im-server-sec af3ae3a7c）后，本地栈换成 chat sec10、server sec5，小米、iPhone 和桌面 QA 驱动都换上新包。三台设备更新后都还登录着。
- **修改密码**（ChangePassword → `imapi.Caller.SignOut`）：
  - 在桌面「隐私与安全 → 修改密码」里改了 sec-w 的密码。桌面回到登录页，提示“密码已修改”；小米也自己回到了登录页。
  - 用新密码重新登录，两边都不需要新设备批准，消息照常解密。
  - 用脚本从一台新设备登录后马上改密码，会被拒绝（20223，登录还在等批准），这是有意的保护。
- **重设密码**（ResetPassword，同一个 `endSessions`）：重设 Alice 的密码后，iPhone 自己回到登录页；用新密码重新登录，不需要批准。
- **被踢下线**（`logout` 现在按原因默认保留加密设备）：管理接口强制 Alice 下线后，iPhone 重新登录直接进入，不需要旧设备批准。
- **登录锁定**（`loginlimit.Guard`）：bob 连续 5 次密码错误后返回 20222，errDlt 为 `60`。
- **桌面建群**（`groups.ts` 的 copyFor 和 `sendGroupCopies`）：
  - 新群 simplify-regress（sec-w + sec-a）的 v1 create 有两个成员的副本，服务器上只有 110 类型的密文。
  - 小米能解密这个群的消息。
- **图片**：小米在群里发了一张图，小米的大图预览和桌面会话里都正常显示。
- **iPhone 收图**（attachment.native 的内存解密，2026-12-29 补测）：
  - 结果：桌面 sec-w 在 step2-group（sec-w + Alice）里发图，iPhone 的缩略图和大图都正常显示。
  - MinIO 里存的是 12857 字节的密文（原图是 12412 字节的 PNG），找不到 PNG 头。
  - 测试环境的限制：本地栈给出的图片地址是「发送方 API 地址/object/…」，再跳到 MinIO 的外部地址（`127.0.0.1:10005`）。局域网上的 iPhone 打不开小米（adb reverse，127.0.0.1）发的图，所以第一次看到重试图标。这不是应用的问题。
  - 补测时的临时设置，测完都已撤回：
    - `compose.lan-media.yaml` 把 MinIO 发布到局域网，外部地址改成 `192.168.2.238:10005`（文件已改名为 `.off`）。
    - 桌面驱动的 API 换成局域网地址；chat 地址不变，所以密钥范围也不变。

## 可选收尾（2026-12-29）

- **改动**：
  - chat 服务端：封禁用户、注销账号申请后的延迟下线改用 `imapi.Caller.SignOut`。
  - chat 和 OpenIM 服务端：Dockerfile 先下载依赖再复制源码。
  - 桌面打包脚本：`package.mjs` 改为按需加载 asar 和 fuses。
- **本地栈**：换成 chat sec11、server sec6。两个镜像都用新的 Dockerfile 构建成功，`go mod download` 在复制源码之前执行。
- **封禁用户**：用管理接口封禁 Alice 后，iPhone 立刻回到登录页；解封后重新登录直接进入，不需要设备批准。
  - 注销账号这条路径只做了编译和单元测试，没有在真机上跑：要真注销一个账号，而且有 1 小时的冷静期。
- **测试环境说明**：本地管理员 chatAdmin 的密码已重新生成，存在 `.artifacts/security-test-20261226/chatadmin.pass`。管理员登录必须带 `version` 字段，否则返回 500（“openim-admin-front version too old”）。
