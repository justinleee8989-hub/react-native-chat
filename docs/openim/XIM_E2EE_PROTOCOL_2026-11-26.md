## 2026-11-27：备份清单分页返回前复查权限（源码，未验证）

chat的E2EEHistoryList在读取清单后再次调用既有checkHistoryDevice：读取期间设备撤销、账号不可用或HistoryFloor越过所读版本，均不返回旧页。保持与history/access的返回前检查一致；普通BK轮换、rekeyRequired仅阻止写入而未退役的旧版本仍允许迁移读取，不把所有并发版本变化一律当成禁止读取。未修改协议、OpenIM或对象存储删除行为。

新增e2ee_history_list_test.go两个测试入口、14个子场景，覆盖权限变化、数据库失败、空页、游标/摘要原样返回、合法旧版本迁移，以及请求前拒绝。全部未编译/运行；这里只增加查询结束时的检查，不宣称跨Mongo集合强事务或已发下载URL即时撤销。8081保留，测试/类型检查/lint/依赖/生成/构建继续排队，无提交推送部署，整体未完成。

# XIM E2EE 协议与原设计差异（2026-11-26）

本表对照已读取的[原设计 §9](https://claude.ai/artifact/9MCE2WjBqwSEssFwzWVd7p#1ed28cad-35a5)和当前独立 worktree 手写源码。以 `chat/pkg/protocol/chat/chat.proto`、各 `e2ee*.go` 的 Check、API 路由与 RPC/model 实现为依据；不是已运行的接口报告，也不证明生成代码、旧服务兼容或安全审计通过。

## 原则与明确覆盖

API 仍在 chat，均为 POST/JSON、`mw.CheckToken`、现有 a2r/RPC/Mongo 路径；字节为 proto bytes/JSON base64。发送者账号从认证上下文读取，不接受正文里的任意用户身份。具体活动设备、会话权限和签名校验由 RPC 负责，初始化/恢复接口按各自规则处理。

OpenIM 源码不增加接口。chat 使用其已有会话成员查询、历史密文读取和业务通知能力。备份改由 chat 直连私有 S3/MinIO，是用户明确选择；退出/重置保留旧本机数据库及草稿、仅显式删除单份，也是用户对原设计自动删除表述的明确覆盖。

## 接口逐项映射

以下路径省略 `/e2ee`。路由核对共33项；组合行按各实际路径分别计数。接口出现于原设计不代表实现没有新增字段。

| 原设计 | 当前接口及差异 | 原因、权限与兼容边界 |
| --- | --- | --- |
| account/set | `/account/set` 保留；reset=true 不负责重置 | 初次建根与二次验证重置分开，避免旧调用绕过验证 |
| account/backup/get | `/account/backup/get` 返回版本及 rekeyRequired | 恢复前取得密文封装，客户端不得忽略待换钥状态；限流故障拒绝 |
| 新增轻量状态查询 | `/account/state/get` 仅返回 backupKeyVersion 与 rekeyRequired | 只查认证账号本人；Mongo投影不返回恢复密文，读取前恢复持久换钥事务。普通状态/备份/配对/份额同步不消耗恢复材料10次/分钟配额；恢复材料接口限额不变。新客户端需要匹配chat，旧服务缺路由时拒绝，不降级调用敏感接口 |
| account/rekey | `/account/rekey` 加自身新证书/时间、完整其余设备证书和份额 | 当前版本+1、完整活跃集合与持久操作计划，处理单机Mongo分步失败；双方需同协议 |
| device/register、revoke、find | 同名三个接口 | 登记证书、撤销签名、公钥目录仍分开；撤销请求明确操作设备和目标设备，目录含根版本与撤销记录 |
| key_package/upload、claim | 同名两个接口；upload加keyVersion | 防止旧版本包在换钥后重新入库；claim配额仍60个/分钟，客户端按60台分批，不是取消100台协议上限 |
| commit/send | 同名；会话+generation+epoch，addedDevices/removedDevices/rejoining | chat核对会话权限及授权设备，客户端核对真实MLS提案；成员快照与Commit/Welcome同文档 |
| commit/pull | 同名；可选afterSeq，返回membership快照及sender、hasMore | 未提供afterSeq从初始seq0读；显式0跳过初始提交；3 MiB字节短页用hasMore续读，最多100条。不能把可选0或false在JSON生成时混为一值 |
| welcome/pull | 同名；新增conversationID/generation范围、roster快照 | 新客户端按会话取最新Welcome，旧无范围请求仅在100条/3 MiB以内保留，超限明确要求范围；快照用于历史验证，不恢复设备的当前权限 |
| key_share/pull | 同名；acknowledgedVersions、afterVersion只读游标、历史sender签名链 | 坏包不ACK，游标可继续读后续版本；旧生成代码还没有afterVersion，必须先生成。旧服务忽略游标导致重复页时拒绝，不伪造ACK |
| backup/set、backup/get | **未按原名实现**；由 `/history/upload`、`/history/access`、`/history/put`、`/history/list` 承担 | 分离密文对象写入、短期下载授权、不可变清单发布及分页。只允许本人有效设备和版本，旧URL只读；不能把原API名称或旧客户端称为兼容 |
| §11换钥迁移，原表无单独路径 | `/history/versions`、`/history/migration`、`/history/retire` | 枚举版本/取得库存摘要，核对迁移计划与DSK签名后封口旧版本；清理待办不能当作物理删除完成 |
| §5扫码，原表无传输路径 | `/device/pair` | 在线业务通知承载加密配对回应；请求ID/接收设备/版本有绑定，服务端不能取得配对秘密 |
| §5免扫码授权，原设计无 | `/device/pair/signal` | 只转发不存储的三步握手（offer/nonce/reveal），支撑两端6位确认码；见下文“2026-12-02”节 |
| §5恢复码更新、重置 | `/account/recovery/update`、`/account/reset` | 前者只重包裹，后者需真实验证码、完整请求ID/版本与可恢复计划；旧超级验证码拒绝 |
| §7成员对账 | `/roster` | 从OpenIM查当前会话成员并返回设备目录，发送前完成移除/加入，不凭通知内容授权 |
| §13补轮次时保留旧消息 | `/message/pull` | 调已有OpenIM历史接口取得密文帧，固定snapshotSeq、分页游标；chat不解密消息 |
| §9.3新代重建 | `/group/get` | 单调generation/epoch查询；用旧代封锁槽与提交竞争，禁止旧代继续发送 |
| §7.5损坏后重入 | `/group/rejoin`、`/group/rejoin/list` | DSK签名请求，绑定群代/轮次/nonce；仅供精确移除旧自己、重新加入授权 |
| §7/9.3主提交者协调 | `/commit/coordinate`、`/commit/presence` | Redis收集短期存在证明，普通与rebuild分域；不把Redis列表当成员身份或MLS证据 |
| 原表无取消路径 | `/commit/cancel` | 远端先封锁具体提交，再清本机pending；接受与取消竞争同一个epoch文档，已接受不能撤销 |
| §12举报 | `/report/submit` | 用户显式同意后披露原签名内容及原因；DSK验签，不上传解密密钥。举报正文可含消息中原有附件材料，须按敏感举报内容处理 |

## Mongo 与对象存储差异

| 原设计 | 当前数据组织 | 要审阅的影响 |
| --- | --- | --- |
| account只列根/SSK/BK封装和版本 | 增加revision、pending mutation及完成/拒绝记录、rekeyRequired、history floor/迁移状态 | 单机Mongo不用多文档事务；公开/密文操作计划恢复完成后再发布新版本。部分成功不能抛弃 |
| device按(user,device)唯一 | 增加活动slot部分唯一索引、已确认份额版本等 | 并发最多10台和迟到份额不复活；升级既有设备、索引与未知状态须实测 |
| 每个KeyPackage一个文档 | `e2ee_keypackage` 每设备一个库存文档，ready/retired/refs、版本CAS | 原子限制200个及消费后重试不复入队。**不是原逐包schema的无损自动迁移承诺**；升级须核实源库及唯一索引，不能直接混用旧部署 |
| commit只含已接受提交 | 增加取消占位/旧代封锁及membership/roster快照 | 占位不是有效Commit，不消耗普通epoch；已有accepted回执仍可精确重试。所有chat RPC必须同时升级后再启用客户端，不能与旧写法混用。Commit表无bson omitempty；model显式$set，保留旧拒绝摘要。cancelled/retired占位的空sender/密文有状态含义，不是有效MLS记录 |
| e2ee_history_backup内存密文字节 | `e2ee_history`清单 + `e2ee_backup_object`对象账本 + 私有对象存储 | 对象有上传租约、配额槽、永久退役标记和重试清理；不能用删除Mongo清单替代对象版本物理清除 |
| 所有字段非空 | Owned对象URL刻意为空，legacy URL才有值；状态记录含阶段字段 | 这是明确的结构差异，Check强制owned=true/URL为空的新清单，旧外部URL不可新写；并非取消对ID/字节/时间/签名的校验 |

数组空值、JSON seq=0/cancelled=false 的保留规则仍需生成后逐接口验收。已有JSON测试只覆盖部分类型，不能声称所有响应已经审计。

## 传输与重试限制

- 备份密文上限4 MiB；JSON/base64和字段需更大入口。此次修复路由统一2 MiB提前拒绝的问题：仅history/upload入口6 MiB，report为3 MiB，普通E2EE请求仍2 MiB。解码后的密文仍受4 MiB Check约束。
- 同时将chat RPC接收上限设为6 MiB：4 MiB密文本身加protobuf字段已超过gRPC默认4 MiB。只改chat RPC启动选项；API到RPC既有20 MiB发送上限不变。
- 新HTTP边界及bufconn RPC源码用例未运行；反向代理和实际部署链路上限仍需验收。
- `commit/pull`已改为实际protobuf总大小3 MiB分页，包含membership；hasMore=true使手机/Web继续短页。API恢复默认接收限额。客户端Mongo PullPage排除roster/Welcome并累计2 MiB，最多100条；内部恢复Pull保持完整快照。旧无范围Welcome超过100条或3 MiB拒绝并要求范围；最终恢复roster也计入响应预算。不以此声称1000设备追赶/内存或性能已通过。

## 当前生成/部署门槛

1. 用户释放验证窗口后，使用现有 `pkg/protocol/gen.sh` 生成，检查afterVersion、commit/pull.hasMore、可选字段、JSON tag及Format脱敏；不手改pb.go。
2. 原生绑定须包含 `acknowledgeOutgoingCiphertext`、`historyBackupCheckpoint`；Web Worker协议9、SQLite文件锁和WASM资产须配套。
3. 先完成源用例、实际Mongo/Redis/S3与四端互通，再检查服务升级顺序和旧库迁移；本表不授权部署、删除旧库或回滚数据。

当前源码未编译、未运行新增用例，没有提交/推送/部署。模拟器与真实通知配置待验证，不可记为通过。

## 生成及日志门禁补充（源码未验证）

chat `pkg/protocol/gen.sh`改为Bash严格失败退出，并检查所有E2EE String替换；假protoc源回归在 `pkg/protocol/gen_test.go`。新registry日志用例覆盖全部生成E2EE类型，普通Zap/String与简化Format两条路径分开检查。当前没有执行生成或测试，afterVersion/hasMore仍缺生成产物，不可宣称可编译或日志安全已验收。

## E2EE错误文本边界（2026-11-26源码变更，未验证）

E2EE HTTP业务错误仍以数值errCode识别；返回errMsg固定为`E2EE request failed`，errDlt为空。RPC内侧也剥离原错误和cause，共享转换层可能补固定文本detail但不能含原错误材料；HTTP再次规范化。合法业务码保持（如20218/20220），未知错误为500。初始HTTP通用认证/请求大小拒绝及panic可能保持固定的既有安全文案，不依赖错误文本判断行为。客户端当前E2EE传输不使用errDlt；此前epoch冲突的数值detail不再返回，需要权威状态仍走原有pull/get接口。


## 2026-11-27：内部会话成员刷新通知（待验证）

新增OpenIM既有business notification的key `xim.e2ee.roster`，data仅`{conversationID}`，ReliabilityLevel沿用可靠隐藏通知（不计未读/不显示聊天消息）。这是chat发出的刷新提示，不新增公开HTTP/RPC接口，也不是MLS提交、成员授权或根密钥确认。客户端只同步已知受保护会话，仍从权威接口获取并验证数据。

chat E2EEAccount内部新增roster_notice_revision/pending/conversation/user/retry_at字段与pending+retry_at索引，在撤销/换钥/重置计划CAS入队。后台先恢复既有持久计划，分批投递并以revision及双字段游标CAS推进；不需要改protobuf生成文件，不修改OpenIM。旧客户端忽略该key，需前后端配套及实际可靠通知回归；当前源码未编译/测试。

2026-11-27 修订：fallback KeyPackage 成功写入后也通过 chat 内部 QueueRosterNotice 入队，持久化失败不返回上传成功。roster_notice_revision 是独立递增任务序号，与账号 revision 解耦；Begin 撤销/换钥/重置及包就绪各自原子增加，旧序号/游标 CAS 不能清除新任务。每批先发可靠 xim.e2ee.devices 自身提示再发 xim.e2ee.roster，全部复用既有 OpenIM 通知；普通包补货不入队。账号创建/登记的目录失效错误现可返回 RetryLater，客户端需继续现有幂等重试。上述源码未验证，无新增 OpenIM 改动。

## 通话加密的原生兼容边界（2026-11-29）

通话仍经现有CallEncryption适配层，Web/原生共享群变更屏障，不改变MLS消息、chat接口或LiveKit线上帧格式。密钥材料绑定会话、群代次和epoch；当前LiveKit环形槽取epoch modulo 16。下面的确认是本地SDK桥接契约，不是服务端协议字段。

- `@livekit/react-native` 3.1.0：在`LocalSenderCreated`时、SDP协商前创建已启用的发送加密器，使用当前密钥槽；`LocalTrackPublished`只接管已有实例，不提供延迟创建回退。未发布实例同样参与换钥及清理。
- `@livekit/react-native-webrtc` 150.1.1：原生创建发送加密器后核对启用状态与槽位，返回`xim-frame-ready-v2:<index>:<UUID>`。JS要求当前槽位及非空实例标识。v2同时要求`senderReplaceTrack`真实成功确认：Android检查原生布尔结果，iOS核对设置后的轨道；JS仅在明确成功确认后改变本地轨道记录：接受`true`，以及iOS新架构把原生`@true`传成的数字`1`；其他返回值及原生拒绝都按失败向上传递。
- 群变化前立即禁用采集，通过SDK的`pauseUpstream`等待发送器解绑；保留加密器与发布轨道，不因换钥反复取消发布/重新协商。确认新密钥后，使用`resumeUpstream`附加原轨道，重新核对账号/通话仍有效才启用采集。暂停、安装或恢复失败均关闭通话。挂断仍停止采集并清理发布及加密器。
- 远端帧暂时解不开有20秒宽限（2026-12-01）：群变更期间，对方可能先用新epoch槽发帧，本端的群变更稍后才落地。Web按槽位计时，只对`MissingKey`生效，安装该槽密钥即取消。原生由`@livekit/react-native`补丁按接收加密器计时，`missingKey`与`decryptionFailed`都计入；状态回到`ok`/`keyRatcheted`、轨道移除或通话关闭即取消。到时仍未恢复，按加密失败关闭通话；其他加密器错误仍立即关闭。20秒是经验值：真机换钥约4–8秒恢复，且长于链路中15秒的确认超时；弱网下的耗时尚未测量。
- 两项变更以已有Yarn补丁和锁文件固定；更新依赖时必须复核补丁应用与对应回归。**不能只更新JS后继续使用旧原生二进制**，旧v1或无确认桥接应被拒绝；Android与iOS均需重建。依赖补丁回归、通话控制器测试和两种原生编译各自验证不同边界，互不替代。

最新实测及限制以[当前验收状态](XIM_E2EE_HANDOFF_2026-11-28.md)和`upstream-pause`证据为准。Android模拟器群变更/挂断已通过；不能据此认定iOS实际媒体、所有设备变更组合、正式性能或安全审计通过。发行门控保持关闭。

## 2026-12-02：免扫码授权、确认码握手与自动换钥（源码；手机批准PC真机通过）

### 配对信号 `/device/pair/signal`

- 转发，并为指定接收设备短时存放（10 分钟）：chat 校验后用 OpenIM 不可靠在线通知（key `xim.e2ee.pair.signal`）发给本账号所有在线设备；指定了接收设备的（nonce、reveal、批准回应）另存入该设备的配对收件箱，供还没连上 IM 的新设备取（`/e2ee/device/pair/inbox`，见 XIM_E2EE_DEVICE_LOGIN_APPROVAL_2026-12-04.md）。广播的 offer 不存放，离线设备收不到，靠新设备重发。
- 请求字段：`deviceID`、`toDeviceID`、`sessionID`（32字节小写hex，即配对请求ID）、`kind`、`payload`。服务端只检查格式和发送方：

| kind | 发送方 | toDeviceID | payload | 额外检查 |
|---|---|---|---|---|
| offer | 新设备 | 空（广播） | 32字节：签名配对请求的 SHA-256 | — |
| nonce | 已登记设备（用户点“核对”后） | 新设备 | 32字节随机数 | 发送方必须是本账号有效设备（TouchActiveDevice） |
| reveal | 新设备 | 回应nonce的那台设备 | 配对请求原文，≤4096字节 | — |

- 日志只记设备ID、kind 和 payload 字节数，不记内容。

### 确认码握手（先承诺后揭示，同 Matrix SAS 思路）

1. 新设备广播 offer（请求哈希），每15秒重发，直到有设备回应；请求过期即停止。
2. 已登记设备弹出请求，用户点“核对”后回 nonce。
3. 新设备只向这台设备 reveal 请求原文（失败重试3次，间隔2秒；仍失败就清掉对端，重新 offer）。
4. 已登记设备核对原文哈希与 offer 一致，然后两端各自计算：
   `SHA-256("xim/pair-check/v1\0" ‖ 请求原文 ‖ nonce)` 取前4字节（大端）模 10^6，显示为 `123 456`。
5. 用户确认两屏一致后点批准，走原有 `/device/pair`（HPKE 加密回应，绑定请求ID、接收设备和密钥版本）。

安全性：服务端想换请求，必须在看到 nonce 之前就承诺自己的哈希；而 nonce 由已登记设备在收到承诺后才生成，所以服务端无法挑选能撞上同一确认码的请求。确认码不是秘密，只用于比对。扫码路径保留，握手失败时仍可扫码。

### 恢复码随配对下发、本机保存

- 批准时把恢复码放进加密的配对回应；新设备完成配对后保存到本机：
  - iOS/Android：钥匙串/Keystore，仅本机、解锁后可读（`WHEN_UNLOCKED_THIS_DEVICE_ONLY`），不随备份同步；
  - Web/PC：AES-GCM 加密后存 localStorage，密钥是不可导出的浏览器密钥。
- 存储键为 `SHA-256([baseURL, userID])`，换账号或服务器不会串用。设置页“备份恢复码”从这里读取显示。

### 自动换钥（撤销设备后）

- 撤销任一设备后，服务端置 `rekeyRequired`，新历史备份和新设备授权都会被拒，直到账号签名/备份密钥换新。
- 触发点：
  - 原生：每次进入且本机已登记时后台检查；批准配对遇到“账号密钥已过期”时先换钥再批准；
  - Web/PC：设备页刷新时检查；本机撤销设备后，若存有恢复码则立刻换钥。
- 规则：有未完成的换钥就续做（不需要恢复码）；需要换钥且本机存有恢复码就直接换，不打扰用户；本机没有恢复码时才提示输入，输对后保存，下次不再问。同一设备同一时间只跑一个换钥。

### Web/PC 配对状态与错误原因

- 待完成的配对请求只在 worker 内存里，不写快照。worker 任一操作失败后会从快照重建引擎；重建时把同一身份的待完成配对交给新引擎（`adoptPairing`），否则配对会在批准后完成失败。
- 未开启加密的设备不再对聊天列表里的加密消息做解密尝试（先只读查询登记状态），避免每次刷新都触发失败和重建。
- 新配对的设备在每个加密群里要等群内其他成员的设备把它加进去（Welcome）。这段等待用 `e2ee.groupInvitationPending` 表示，属于正常状态，聊天列表不提示错误；其他群同步失败照常提示。
- 配对各步检查失败时带固定的原因码（如 `pairing.finish.no_request`、`pairing.request.expired`），只用于诊断日志，不含用户数据；原生端尚未接入原因码。

### 验证

- 单元测试：Rust 配对测试（含换钥后的原生设备批准新浏览器）、worker 原因码跨线程、重建保留配对、未登记设备不解密。
- 真机（iPhone 批准 PC 桌面端，第20、21、26轮）：两端确认码一致，批准后设备数 1→2，PC 拿到恢复码、无需手输，PC 端引擎错误 0；第26轮配对后聊天列表和设备页均无错误提示。
