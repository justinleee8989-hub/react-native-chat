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

## 测试中发现并修掉的

- release 检查脚本在 Hermes 字节码里找不到「明文 http 服务器」：Hermes 的字符串表会共用前缀，网址前面可能紧跟别的字母，正则里的 `\b` 就匹配不上。已去掉（commit `063bb7f`）。

## 没有测到的

- SDK 自己写在手机里的日志文件：release 包不能 run-as，读不到。
- Mac 桌面版在新 CSP 下登录之后的流程（收发消息、文件、通话）。子代理只验证了登录页和 wasm / worker。Windows 按要求没测。
- chat 在 `DEPLOY_ENV` 未设置时拒绝 superCode：只有 Go 单元测试，没有起一个生产配置的容器试。
- 客户端发通知类消息被网关拒绝：只有 Go 单元测试；正常消息收发不受影响已在真机确认。
- 「核对过的联系人变了，新群密钥不发给他」这一步：界面提示已确认，但没有在真机上造出 Alice 新建群密钥的场景去看拦截本身，靠单元测试。
- 通话、推送：这次改动没动，未测。

## 测试后现场

- 本地栈已换回原镜像；`compose.security-local.yaml` 留着，需要时叠加上去即可。
- 小米上留着 `com.anonymous.example.sec`（sec-a 登录，密码锁已关、隐私屏幕已关）。
- iPhone 的 XIM本地 现在是 security 分支的包，隐私屏幕开着（alice 账号），连的是已换回旧镜像的本地栈。
