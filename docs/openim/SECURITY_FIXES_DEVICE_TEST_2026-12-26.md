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

## 没有测到的

- SDK 自己写在手机里的日志文件：release 包不能 run-as，读不到。
- Windows 桌面版按要求没测。
- chat 在 `DEPLOY_ENV` 未设置时拒绝 superCode：只有 Go 单元测试，没有起一个生产配置的容器试。
- 客户端发通知类消息被网关拒绝：只有 Go 单元测试；正常消息收发不受影响已在真机确认。
- 「核对过的联系人变了，新群密钥不发给他」这一步：界面提示已确认，但没有在真机上造出 Alice 新建群密钥的场景去看拦截本身，靠单元测试。
- 推送：这次改动没动，未测。通话只在桌面接听测过。

## 另外看到的（未修）

- 加密媒体播放器的 iframe 用了 `sandbox="allow-scripts allow-same-origin"`（`features/im/infrastructure/e2ee/web/media-player.ts:75`），Chromium 提示这样的组合可以自己去掉 sandbox。播放器页面是 App 自己的文件，并且有单独的 CSP，所以风险不大，但这个 sandbox 实际上不起作用。这是原有代码，不在这次的审查报告里。

## 测试后现场

- 本地栈已换回原镜像；`compose.security-local.yaml` 留着，需要时叠加上去即可。
- 小米上留着 `com.anonymous.example.sec`（sec-a 登录，密码锁已关、隐私屏幕已关）。
- iPhone 的 XIM本地 现在是 security 分支的包，隐私屏幕开着（alice 账号），连的是已换回旧镜像的本地栈。
- 桌面测试：Electron 和本机 TLS 前置已停；测试用户数据「XIM Sec Test」移到了废纸篓；桌面包和 `compose.desktop-tls.yaml`、`tls/` 留在 `.artifacts/security-test-20261226/`。小米和桌面互发的测试消息留在 sec-a / sec-b 的会话里。
