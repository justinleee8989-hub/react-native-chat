## 2026-11-29：正式 WAL 源码真机核心性能与中断回归通过

原生引擎启用加密WAL并验证FULL同步，未采用NORMAL/OFF。257项宿主release核心测试通过；已通过且源码未改动的百万步portable模型单独保留原证据，不重复计入本轮。早先debug全量运行在进入重复模型时主动结束，不能记为全量通过。新增升级夹具最初漏v:1导致搜索按规则跳过，修正夹具后断言通过，生产搜索规则没有放宽。

正式源码无诊断计时插桩的Android physical-text-performance2：各100条，encrypt P95 1.107ms、decrypt P95 1.171ms，全部正确且低于10ms。physical-large-performance1：1000叶认证群、100次不同self-update接收持久化，P95 103.681ms、最大117.140ms，提交均82877字节，全部epoch/成员/exporter核对通过。该大群场景仅两个引擎，不证明1000台在线同步；文字只测Rust/SQLCipher，不测JSI/UI。

physical-core-wal1在同一Android真机运行257项release核心回归通过，包括真实SQLCipher事务与子进程中断恢复；单独QA目录与合成数据，不读取个人应用库，不代表App/Keystore/JSI、逐SQL故障或物理掉电验收。完整证据在physical-text-performance/；原失败、诊断副本和对照样本全部保留。

四项其余正式性能（冷列表、群在线收敛、千提交追赶、万条Wi-Fi换钥）和应用侧耗时仍未通过；四端最终产物正准备纳入登录失效绑定保留及本次WAL修复。Android手机目前仍为旧QA12，尚未装入WAL原生库，不将独立核心测试称为手机App已升级。Release门控关闭，无提交推送部署，全部需求尚未完成。

## 2026-11-27：已执行证据优先于下方源码阶段记录

下面保留的“未运行/排队”日期条目是开发历史，不是当前窗口限制。用户已允许串行验证，当前已完成：宿主常规Rust 227项+集成3项、Android/iOS模拟器核心各227项（含真实SQLCipher子进程事务中断）、Web/桌面真实OPFS各140项、前端逻辑1169项、UI1175项、组件库512项/34快照，以及真实Mongo/Redis、OTP和MinIO版本化/Object Lock专项。原规模100×10000成员模型仍在运行，不计作通过。

固定配对向量在宿主、真实浏览器WASM、Android arm64与iOS模拟器arm64各2项通过。前端lint/types和Web/Android/iOS构建及四端登录启动已通过；独立原生JSI/Keychain跨应用进程验收入口已准备，尚未运行。实际登录业务、完整多端/通话媒体、真实设备/网络性能、平台掉电/升级及配置相关项目仍未由这些证据替代。

证据目录：`evidence/2026-11-27-e2ee-validation/`；当前队列及失败修复见[验证日志](XIM_E2EE_VALIDATION_2026-11-26.md)。旧库和草稿保留，Release门控保持，无提交推送部署。

## 2026-11-27：底层建群与 Welcome 的独立崩溃覆盖（源码，未执行）

新增 `native/raw_initial_crash_tests.rs`：底层 create_group、join_from_welcome 各在 MLS 写入后、COMMIT 前、COMMIT 后退出66，共六项子进程场景。测试钩子仅 cfg(test)，限定合成群与专用环境变量；生产接口与绑定未变化。认证 stage/accept/discard/Welcome 及竞争 Welcome 替换已有独立源码用例，本次不重复添加。

重开断言覆盖群状态回滚/提交、一次性 KeyPackage 消耗、旧群历史及待发草稿保留、不制造认证 pin/checkpoint/pending 记录，并以两台合成引擎验证后续双向通信。底层 create_group 提交后丢失 Welcome 返回值时不能覆盖原群重做；测试明确保留此限制，产品仍使用认证 stage/accept 的持久待提交流程。底层 Welcome 提交后重复调用拒绝，但原群应保持可通信。

六项场景全部未编译/运行；仅源码审阅及空白检查，不代表 SQLCipher/移动平台强杀、FFI 或掉电验收通过。8081 保留，验证继续排队；未提交、推送或部署，后端与 OpenIM 未修改，整体未完成。

## 2026-11-27：成员校验的同快照提交中断入口（源码，未执行）

独立OPFS QA新增group-verify-members在COMMIT前/后两项，清单现为70个操作、140项源场景。真实WASM双设备建组已固定成员根，所以此次正常校验前后引擎快照应相同；使用数据库revision判断事务是否完成，提交后恰好增加1，提交前不增加。不篡改内部pin记录来制造快照差异。

重开后验证同一成员集合、身份及双方epoch导钥保持；正确重试只增加数据库revision，错误目录（缺成员、重复、群外合法设备、改DSK、改证书）必须拒绝且revision与快照都不变。第三个合成设备只供群外目录输入，库不受修改。公开证书仅在QA阶段内存传递，不写下载报告；没有新增产品协议或打开实际用户库。

新增Worker已接入静态服务白名单及摘要清单；会话夹具增加只读revision/快照观察，不修改生产store。140项均未生成、编译或执行；轻量git diff空白检查无输出不能证明功能正确。平台配额/掉电、所有接口内部逐SQL故障及四端互通仍待验收。8081保留，验证继续排队，无提交推送部署，整体未完成。

## 2026-11-27：离线坏帧保存的存储中断入口（源码，未执行）

OPFS QA新增rejectFrame在COMMIT前后两项，当前69个操作、138项源场景。调用真实rejectWorkerFrame/WASM/OPFS，在坏帧记录及额度变更之后才启用提交中断，地址派生不算目标故障。提交前无坏帧记录，提交后保留原字节；同一序号重复保存不再次增加额度，更换该序号的字节必须拒绝且快照不变。

坏帧使用单独分区，已有可信历史和账号身份不变，保存坏帧本身不推进离线扫描游标。固定合成坏字节只用于这一持久化边界，不证明全部消息认证错误、真实SDK分页、配额耗尽或平台掉电通过。

Worker已加入静态服务白名单及摘要清单。138项全部未生成/编译/运行；8081保留，测试/类型检查/lint/依赖/生成/构建排队，无提交推送部署，整体未完成。后续仍需核对VerifyMembers等未独立覆盖的状态路径，四端应用性能驱动/明文基线、推送配置和真实跨端/安全证据没有被本轮场景数替代。

## 2026-11-27：图片缩略图与视频封面的存储中断入口（源码，未执行）

OPFS QA分别对image/video的sealPreview及finishPreview添加COMMIT前后八项，当前68个操作、136项源场景。核对预览进度/随机storageId与密文同一次恢复，提交后的见证只包含公开进度和密文摘要；同原文重封装不写新记录，更改原文必须拒绝，确认后URL不得被另一个回执替换。

检查同一合成原文的预览密文不同于原附件，图片描述携带thumbnail、视频携带cover用途；入队并本机合成ACK后原分块/预览缓存共同退役，消息历史保持。明文和描述只在Worker夹具中检查，未发送到页面报告；不把不同密文断言等同完整密码学用途隔离审计，也不代替原生播放器、远端上传和多端解密。

两个模块已加入静态服务白名单及摘要清单。136项均未生成/编译/运行；8081保留，测试/类型检查/lint/依赖/生成/构建继续排队，无提交推送部署，整体未完成。

## 2026-11-27：已确认附件缓存的分批清理中断入口（源码，未执行）

OPFS QA新增collectAttachmentGarbage的COMMIT前后两项，当前64个操作、128项源场景。使用33块合成附件验证32块一批的清理游标与缓存记录删除同一事务恢复：提交前重做首批，提交后从第33块续接，结束后重复清理不再改快照。

种子同时保留未确认的另一附件、独立待发草稿、文字历史和已确认附件消息历史。上传缓存尚未获得消息ACK时不得清理；之后只删除已确认附件缓存，其他记录及上传任务保持。该入口不删除任何产品数据库、旧档案或重置草稿，也不证明物理页擦除、真实上传/SDK确认或移动平台故障通过。

两个QA模块已加入静态服务白名单及摘要清单。128项全部未生成/编译/运行，8081保留，测试/类型检查/lint/依赖/生成/构建继续排队，无提交推送部署，整体未完成。

## 2026-11-27：离线扫描游标与待发消息跨代迁移中断入口（源码，未执行）

OPFS QA增加saveHistoryCursor和retargetOutgoing各COMMIT前后四项，当前63个操作、126项源场景。游标检查afterSeq/snapshotSeq一起恢复、相同写入重试幂等、过期CAS及回退拒绝，另一会话游标不变；合成序号只测试持久化，不冒充真实1000条离线消息已经拉取。

跨代夹具包含已确认历史和已有旧密文但结果未知的待发消息。重建到第二代后中断retarget，核对草稿/原密文不变而待发元数据整体切换，拒绝回退和跨会话迁移。新代首次加密产生不同密文、重试沿用同密文；之后接收旧发送尝试的迟到ACK，原文历史仍记录第一代且不残留重复待发。仅本机合成ACK，不调用真实SDK或证明网络未知结果已经验收。

Worker已加入静态服务白名单及摘要清单，126项全部未生成/编译/运行。8081保留，测试/类型检查/lint/依赖/生成/构建继续排队，无提交推送部署，整体未完成。

## 2026-11-27：备份迁移计划与旧钥退役的存储中断入口（源码，未执行）

OPFS QA新增prepareHistoryMigration和completeHistoryMigration各COMMIT前后四项，当前61个操作、122项源场景。夹具先生成真实消息备份与本机合成ACK，再用真实WASM轮换至版本2，封装并确认新版本全部历史/证据流。待发草稿不纳入已完成备份，却必须在迁移前后保留。

准备中断核对精确签名清单及版本1/2备份钥共同恢复；完成中断只有提交后才出现旧钥退役。错误目标摘要返回Message且快照不变，正确回执可重复确认，退役后旧floor计划返回Identity；账号/设备身份、历史与未发草稿保持。该入口不连接chat或对象存储，合成ACK/完成指令不证明云对象真的删除，真实版本化S3、失败重试与CAS仍须独立验收。

两个模块已加入静态服务白名单和摘要清单。122项全部未生成/编译/运行，轻量空白检查不能替代功能证据。8081保留，测试/类型检查/lint/依赖/生成/构建继续排队，无提交推送部署，整体未完成。

## 2026-11-27：扫码登记的存储中断入口（源码，未执行）

独立OPFS QA增加pairing/finish在COMMIT前后中断的两项源码，当前59个操作、118项场景。begin/approve仅建立临时握手，核对它们不改变持久快照；种子Worker关闭后原批准密文不得恢复临时私钥或完成登记。故障Worker重新进行真实WASM握手，仅在finish保存设备登记时启用中断。

重开后未提交状态须无登记并重新扫码，已提交状态须精确保留原证书/阶段；双方保持同账号根而DSK/HPKE独立。原设备库在配对期间不变，确认接续后以真实MLS建组比较双方派生钥。见证仅为公开登记摘要，批准密文作为阶段内存输入，不保存到报告。该入口不调用实际二维码摄像头、推送、服务端批准/登记或其他平台，不代替这些验收。

新Worker已加入静态服务白名单及摘要清单。118项均未生成/编译/运行；原生8项与Web11项接收器归属回归同样排队。8081保留，无测试/类型检查/lint/依赖/生成/构建，无提交推送部署，整体未完成。

## 2026-11-27：恢复码变更与账号重置的存储中断入口（源码，未执行）

OPFS QA补充恢复码变更stage/complete，以及账号重置prepare/save-code/submit/complete/refresh-keys，共七个操作各COMMIT前后14项；清单现为58个操作、116项源场景。恢复码准备保持只读，保存和完成核对精确签名载荷、状态及身份；完成后再次盲目完成按核心协议拒绝，产品应先读pending。新恢复码只以本次内存钥匙封装传递，报告不保存秘密；快照扫描只检查合成恢复码的完整明文字节，不代表完整内存安全审计。

重置夹具使用同账号独立新设备库，核对草稿、saved/submitted标记、恢复码可见性和登记阶段一起恢复；旧设备历史与未发草稿保持。新增同账号第三台rotator设备用真实WASM生成版本3封装，验证重置未完成时换钥接续：原重置请求/AMK/DSK/HPKE保留，SSK及备份钥版本整体更新，拒绝错误签名、错误requestId和版本回退，重试复用证书。控制器等待origin与rotator的准确设备库锁释放；不把rotator误当其他账号范围。

上述只增加本机合成存储断言，不执行真实重置、服务端OTP/CAS、目录指针切换、云删除或旧库清理。四个新QA模块已列入静态服务白名单及源清单。116项全部未生成/编译/运行；8081保留，测试/类型检查/lint/依赖/生成/构建与跨端安全验收排队，无提交推送部署，整体未完成。

## 2026-11-27：单份档案删除及账号重置固定原操作归属（源码，未验证）

原生档案列表/单份删除在入口固定账号、令牌、服务地址，并在存储队列、档案锁、重置草稿锁及读写返回后检查归属。失效回调不再改用新账号计算档案键或删除目标；写入原账号的deleting意图保留供显式重试，已完成的原账号单份操作不回滚、不扩展到其他档案。Web在最终目录提交返回后也检查current，晚返回不报告成功且释放设备锁。

原生重置草稿所有公开入口固定归属，派生键、等待共享准备、读取目录/备份、生成和保存材料之后均检查；prepare的共享Promise返回前也检查当前调用者。publishAccountReset在提交意图、保留旧库、远端响应、打开/登记替换设备、安装指针和完成草稿各阶段返回后检查，失效后不继续下一阶段。原有已确认重置的当前草稿完成语义保持；退出时不新增任何旧库或旧草稿清理。

新增37项源回归：原生档案11、重置草稿13、重置发布12、Web目录完成1。全部未运行，仅使用测试夹具；本轮没有实际删除数据库/草稿、发起账号重置或连接新环境。后端分页14项及原有102项OPFS场景也仍待验证。8081保留，测试/类型检查/lint/依赖/生成/构建排队，无提交推送部署，整体未完成。

## 2026-11-27：设备信任、安全码与成员授权的存储中断入口（源码，未执行）

OPFS QA新增verifiedDevices、contactSafety首次固定/显式确认/更换根确认、authorizeGroupAccounts和pendingGroupAdmissions消费，六个操作各COMMIT前后，共12项；当前51个操作、102项源场景。实际WASM生成公开身份与签名材料，检查快照、固定根和人工确认标记共同恢复，重试幂等；错误安全码不得修改状态，旧根不能通过目录自动覆盖已确认的新根。

批量设备校验按现有语义过滤无效证书，重复设备标识则必须使整批回滚，不能遗留先处理成员的固定根。授权及消费保持会话隔离，无效账号输入不得留下部分授权。另一真实生成的签名根只模拟本机联系人根替换，不代表服务端账号重置获准；本机消费夹具也不证明真实MLS成员/服务端目录的授权交集。

两个QA模块已列入静态服务白名单与摘要清单；公开身份只作阶段内存输入，不写入下载报告，不使用真实账号。102项场景和本轮40项产品回归均未生成/编译/运行。8081保留，测试/类型检查/lint/生成/构建与跨端/安全验收继续排队；无提交推送部署，整体未完成。

# XIM E2EE 持久化故障矩阵（2026-11-26）

本表审阅入口为 `example/modules/xim-e2ee/src/bindings.rs`、`portable/command.rs`、native实现和 Web Worker 存储层。它是逐接口核对的工作底稿，**不是所有接口已覆盖或已通过**。本轮新增测试全部排队；未使用旧版本运行结果补填。原设计要求每个改变状态的接口在写入前后崩溃；单个包装器回滚测试不足以满足此要求。

路径缩写同 [§13边界表](XIM_E2EE_BOUNDARIES_2026-11-26.md)。`R` = `example/modules/xim-e2ee/src/`。每一行列出的接口应独立获得证据，即使共用事务方法也不能只测其中一个。

## 证据等级与统一断言

- **候选回滚**：portable 内存快照事务，主动返回错误。只能证明候选不替换已接受状态。
- **SQL拒绝**：真实SQLite触发器 ABORT 或模拟数据库commit拒绝；两者必须分开标注。不是进程终止，也不等于磁盘满。
- **进程退出**：子进程不运行析构，在明确提交边界退出，父进程用相同密钥重开。不是模拟器强杀、OS掉电或每条写入故障。
- **平台故障**：实际 SQLCipher/OPFS、Worker/手机进程终止、磁盘/配额、系统钥匙串、服务器和对象存储故障。这些仍待环境窗口。

提交前失败应保留原状态；提交后丢响应应恢复已提交状态，并能通过稳定ID/原样密文/登记结果识别重试。结果不确定时不能盲目重做随机加密、覆盖密钥或把“错误返回”当作回滚证明。任何失败不得先向UI/网络发布未持久结果；历史、旧数据库和重置草稿遵守用户保留要求。日志不输出恢复码、私钥、BK、明文或fixture秘密断言内容。

## 本轮新增账号轮换子进程用例（待执行）

`N/account_rotation_crash_tests.rs::account_plan_keys_and_old_history_survive_process_exit_atomically`：prepare/confirm/当前share分别4个事务边界退出53；重开检查完整pin/计划/当前旧钥/阻断状态，原样重试和保留原文/草稿。仅临时合成夹具、专用test环境变量、cfg(test)钩子；未运行。历史share、撤销、install内部每条SQL以及真实平台终止仍不据此算通过。

## 本轮新增撤销子进程用例（待执行）

`N/device_revocation_crash_tests.rs`：self/other签名3个边界、ACK单语句写前/写后退出54；重开精确重试、错误ACK与SQL触发器拒绝，上传完成仍保持必要换钥阻断和旧历史/草稿。仅源用例，未执行；真实服务端接受后客户端断开仍要联合验收。

## 本轮新增历史份额子进程用例（待执行）

`N/account_key_share_crash_tests.rs`（rotation crash模块的historical子模块）：当前3/缺2时接收2，4个边界退出53；退休钥只在提交后出现，精确重试不回退当前SSK/BK/证书/版本。源码未运行，不代替历史份额权限/真实推送及90天离线场景。

## 本轮新增初始群子进程用例（待执行）

`N/initial_group_crash_tests.rs`：stage/accept/discard/welcome各3边界退出55；provider/pin/待提交/checkpoint同事务，重开恢复双端通信、一次性包正确消费且草稿保持。未运行，竞争Welcome替换与后续成员更新不在此项范围。

## 本轮新增群变更子进程用例（待执行）

`N/group_update_crash_tests.rs`：三种stage、本机添加接受、远端竞争提交、精确取消，在MLS写后/事务提交前后退出56。对应pending wire/Welcome/轮换时间/checkpoint与MLS恢复，加入/移除后的解密权限、旧ACK不影响新提案、历史草稿保留。已补代码并格式化，未编译运行；不是每条SQL/所有证书更新/OS掉电覆盖。

## Native SQLCipher 与绑定

| 接口 / 状态变化 | 持久化边界与当前源码证据 | 未覆盖项 |
| --- | --- | --- |
| `open`：身份、schema、索引迁移、租约 | `R/native.rs`；`tests/native_storage.rs` 重开和竞争进程租约；新增 `N/open_crash_tests.rs` 首次建库/旧搜索迁移退出63（未运行） | 内部provider迁移及每条SQL、磁盘满、移动端Keychain与文件建立之间的恢复 |
| `bootstrap_account`、`prepare_recovery_code_change` | 引擎生成材料后由JS保存草稿；恢复码变更仅验证成功后pin | `R/bindings_recovery_tests.rs`已补无效恢复码不留pin源码但未运行；native Keychain/草稿跨存储终止；秘密发布之前确认保存 |
| `restore_account` / `register_restored_account_device` | **本轮修复**：pin与设备注册同一事务；`N/account_enrollment_tests.rs` 真实INSERT ABORT、重开、冲突、精确重试 | `N/account_enrollment_crash_tests.rs`已补pin后/提交前后进程退出源码未运行；R/bindings_recovery_tests.rs已补工作线程完整恢复码解封→注册失败→关闭重开/精确重试源码未运行；实际平台绑定与系统存储故障仍缺 |
| `begin_device_pairing`、`cancel_device_pairing` | 临时握手仅内存；`N/device_pairing.rs` restart/expiry/cancel | 平台进程退出后旧响应拒绝；无秘密缓存到JS/磁盘 |
| `approve_device_pairing`、`finish_device_pairing` | approve验证后pin；finish在同一事务pin+设备，成功后清握手；已有协议往返测试 | `N/device_pairing_tests.rs`新增真实INSERT ABORT后同握手重试及成功重开源码；新增device_pairing_crash_tests覆盖pin后/提交前后退出源码；尚未运行，平台COMMIT/磁盘故障仍缺 |
| `generate_key_package`、`initial_key_packages`、`replenish_key_packages`、`acknowledge_initial_key_packages` | `R/native.rs` provider私钥与待上传批次持久化；现有字节重试/错ack/过期用例 | `N/key_package_storage_tests.rs`新增批次中段/ACK/替换SQL ABORT和重开源码，未运行；`N/key_package_crash_tests.rs`已补initial/refill/ACK普通和备用包首写/提交前后退出源码未运行；raw/认证单包新增`N/key_package_single_crash_tests.rs`提交前后退出59源码；服务端已消费后响应丢失与FFI仍待验收 |
| `create_group`、`stage_initial_group`、`accept_initial_commit`、`discard_initial_commit`、`join_from_welcome`、`join_certified_welcome` | `N/initial_group_crash_tests.rs`认证stage/accept/discard/Welcome各3边界及竞争Welcome替换4边界；新增`N/raw_initial_crash_tests.rs`底层create/join各3边界退出66 | 全部未运行；底层create提交后丢失返回值不可原群重做。逐SQL故障、真实FFI/平台强杀/掉电和所有内部provider写点仍缺证据 |
| `stage_member_addition`、`stage_member_removal`、`stage_self_update`、`apply_membership_update`、`apply_self_update`、`apply_certified_self_update`、`discard_rejected_group_update` | pending与MLS合并事务；`N/group_update_crash_tests.rs`三种stage/本机接受/竞争提交/取消退出56；`N/certified_update_crash_tests.rs`已换证的本机/远端应用四边界退出62 | 全部未运行；逐SQL故障、真实账号换钥→推送→MLS提交组合和未知网络结果仍待验收 |
| `verify_certified_group_devices`、`verified_device_identities`、`contact_safety`、`confirm_contact_safety` | **不是纯getter**：写信任pin/确认记录；新增`N/device_verification_crash_tests.rs`首pin/提交前后退出61、第二pin SQL ABORT；contact_safety确认/首次pin退出60源码 | 全部未编译/运行；群恢复快照逐SQL、真实桥接/平台强杀/磁盘与OPFS故障仍待验收 |
| `prepare_group_rejoin`、`quarantine_group`、`quarantine_unrecoverable_group`、`activate_group_generation` | rejoin/consensus/generation事务；保留历史，移动未发草稿 | `N/group_generation_crash_tests.rs`已补rejoin/quarantine/activate首草稿及提交边界退出源码未运行；全员损坏证明、并发队列/代数变化仍缺，不得迁移已发证据到新代 |
| `dismiss_conversation` | `N/group_dismissal_tests.rs`：真实SQL ABORT；新增提交前/提交后子进程退出、跨代MLS清理、历史草稿保留 | **新用例未运行**；每条delete中断/真实掉电/物理页擦除不在本用例证明内 |
| `enqueue_outgoing`、`encrypt_outgoing`、`acknowledge_outgoing`、`encrypt` | 新 `N/outgoing.rs` wire/ratchet/回执事务；`N/outgoing_tests.rs` SQL拒绝；`N/outgoing_crash_tests.rs` 三接口各提交前后子进程退出源码；`N/outgoing_generation_tests.rs` 跨代迟到确认和旧草稿缺wire拒绝 | 全部未运行；SDK未知结果、旧库缺wire记录、跨代/跨端需真实验收；raw encrypt新增N/raw_encrypt_crash_tests.rs提交前后退出65源码，检查ratchet与正常发件箱接续；仍不能当幂等发送接口 |
| `decrypt`、`decrypt_for_account` | 新 `N/message_receive_crash_tests.rs` 对两入口在完整ratchet/消息/证据/FTS事务提交前后退出、重开/重复接收/下一消息源码 | 未运行；基础MLS fixture不替代全部证书/移动端强杀/SQLITE_FULL场景 |
| `buffer_history_message`、`drain_history_epoch`、`save_history_scan_cursor`、`reject_history_frame` | `N/offline_history.rs` inbox/游标/拒绝记录 | 新增 `N/offline_history_crash_tests.rs` buffer/frame/cursor/接收后清队列/rejected标记退出源码未运行；真实SDK/平台kill仍缺，不能先推进游标再丢未保存密文 |
| `enqueue_attachment_upload`、`seal_attachment_file`、`open_attachment_file` | `N/attachment_outbox.rs`、bindings文件转换；退出57/58及发布后目录刷盘源码，材料重开与ack清理/先认证后发布测试 | 真实文件→FFI→队列→上传组合终止、OS掉电/目录刷盘兼容、配额不足；修改源文件重试不能复用nonce |
| `prepare_history_backup`、`acknowledge_history_backup`、`import_history_backup` | `N/history_backup.rs` + `N/history_coverage.rs`迟到证据覆盖与immutable pending清单；新增 `N/history_backup_crash_tests.rs` 三入口各提交前后子进程退出、真实签名证据与历史/FTS/receipt共同恢复源码 | 新用例未运行；逐SQL故障、实际上传丢响应/远程删除后恢复仍缺 |
| `prepare_history_migration`、`complete_history_migration` | `N/history_migration.rs` 新增完成前覆盖重检、精确完成回执；`N/history_migration_crash_tests.rs` 计划、旧钥、最终回执各提交前后退出及receipt失败源码 | 全部未运行；真实远端清理和平台WAL恢复仍缺，不能只凭客户端ack删除旧BK或旧对象 |
| `prepare_account_rekey`、`confirm_account_rekey`、`apply_account_key_share` | `N/account_rotation.rs`、`account_key_share.rs`；`account_rotation_storage_tests.rs`、`account_rotation_crash_tests.rs`、`account_key_share_crash_tests.rs` 已有当前/历史份额、计划、pin与当前/退休钥提交边界退出源码 | 全部未运行；内部每条SQL写失败、移动端真实强杀、并发远端换钥仍缺证据，不能只凭事务边界测试声明全覆盖 |
| `sign_device_revocation`、`acknowledge_device_revocation` | `N/device_management.rs`；`device_revocation_crash_tests.rs` 已有self/other签名三个边界、ACK写前后退出、精确重试/错误ACK/SQL拒绝，检查轮换阻断与旧历史/草稿 | 源用例未运行；服务端已接受但客户端断开、群同步和备份暂停的真实联合验收仍缺 |

读取类接口也需留意惰性初始化。例如provider验证可能写pin，journal地址计算可能建立索引种子；不能仅依据方法名判断无写入。纯读行为和完整导出列表还需结合调用者逐项审阅，当前表不宣称覆盖全部内部接口。

## Portable / Web Worker / Desktop

`W/state-session.ts` 把引擎快照、journal追加和缓存移除交给同一 `store.commit`。返回值在提交成功、账号仍有效后才发布。异常后重新读持久状态而非假设回滚；重新读取失败则封锁会话。`state-session.test.mjs` 的commit前失败、commit后响应丢失、重新读取失败只证明通用包装器的模拟边界。

| 操作族 / 具体入口 | 已有源码定位 | 尚缺实际故障证据 |
| --- | --- | --- |
| enrollment/recovery/pairing/reset/recovery-change专用Worker命令 | `P/account_bootstrap_tests.rs`、`account_tests.rs`、`pairing_tests.rs`、`account_reset_tests.rs`、`recovery_change_tests.rs`；`W/account-enrollment.test.mjs` / `worker-runtime.test.mjs` | 每个命令真实WASM→OPFS提交前后Worker终止；配对内存态在失败后不可继续发布 |
| `PreparePackages` / `AcknowledgePackages` | `P/membership_tests.rs` 原样batch重开、错误ack保持快照 | 真OPFS与服务端上传响应丢失、每种包独立注入 |
| `StageInitial` / `AcceptInitial` / `DiscardInitial` / `JoinWelcome` | `P/membership_tests.rs`、initial/welcome实现 | 各命令真实持久化未知结果；消费KeyPackage和入群同一次提交 |
| `StageAddition` / `StageRemoval` / `StageSelfUpdate` / `ApplyUpdate` / `DiscardRejectedUpdate` | membership模型与具体成员测试；新增 `P/membership_rejoin_tests.rs` | portable候选不等于OPFS事务；每个命令都需要真Worker崩溃点 |
| `VerifiedDevices` / `VerifyMembers` / `ContactSafety` / `AuthorizeGroupAccounts` / `PendingGroupAdmissions` | 信任pin、成员授权与消耗记录 | 失败时不留部分授权、不重复消费授权；完整调用者写入审计 |
| `PrepareGroupRejoin` / `QuarantineGroup` / `QuarantineUnrecoverableGroup` / `ActivateGroupGeneration` / `DismissConversation` | lifecycle/dismissal事务；解散测试主动失败后快照不变 | 真Worker终止；旧快照不能被新生命周期误覆盖 |
| 出站/入站/journal/附件专用命令、`RetargetOutgoing` / `SaveHistoryCursor` | `P/outbox_tests.rs` / `message_receive_tests.rs` / `attachment_upload_tests.rs`；`W/opfs-records.test.mjs` | 真SQLite配额故障、同时snapshot/record/removal状态；网络已发但UI未收到响应 |
| `ApplyAccountKeyShare` / `ConfirmAccountRekey` / `SignDeviceRevocation` / `AcknowledgeDeviceRevocation` | 账号模型、rekey/revocation测试 | 当前/退休钥/成员暂停状态共同持久；真实远端并发和90天离线 |
| `PrepareHistoryMigration` / `CompleteHistoryMigration` / `CompleteHistoryBackup`，backup/import专用命令 | `P/history_*tests.rs`；`W/worker-backup.test.mjs` / `worker-history-import-rpc.test.mjs` | 版本竞争、真实对象存储未知结果与物理删除回执 |
| `SetHistoryPolicy` / `PrepareLogout` / `AcknowledgeLogout` / `CollectAttachmentGarbage` | account/logout、history policy及cache删除实现 | 旧历史不能被缓存清理误删；用户撤销/重置/退出时保留旧库与草稿 |
| 本机档案显式单份删除、目录/钥匙串切换 | `A/local-archive-store.native.ts`、`W/local-archives.ts`、相关测试 | SQLCipher/OPFS、Keychain/IndexedDB/Electron keyring跨存储失败；逐份授权，禁止扩展为全部清空 |

## chat 与对象存储

`chat/pkg/common/db/database/e2ee_account_mutation_test.go` 和 `e2ee_account_reset_test.go` 覆盖分步失败/重试，model层有Mongo唯一登记、Commit CAS、KeyPackage领取、share ACK和历史版本用例。源码存在不代表当前真实Mongo执行成功。后端不改OpenIM。

后续应逐条记录 account初始化/登记、device撤销、rekey准备/确认、recovery change、reset、group初始/commit/generation/rejoin、KeyPackage领取/上传、backup分片上传/发布/迁移/删除每个阶段的故障。chat直接使用对象存储；上传成功响应丢失、metadata发布失败、删除失败/版本化删除、清理任务重启都需要真实S3/MinIO验证。不能把mock成功删除当作物理清理回执。

## 下一步与执行限制

继续补接口源码和独立用例，优先配对安装存储失败、FFI恢复码失败、未覆盖的多写点事务。只有用户释放验证窗口后才执行测试/生成/构建；本文件不授权启动这些任务。每条通过证据需包含提交/工作树版本、平台、具体入口/故障点、重开可见状态、重试结果和脱敏日志。

## 附件新增退出用例（待执行）

`media_file::crash_tests`覆盖seal/open的staging创建/全部校验落盘/发布，以及Android独有预留空文件；退出58。`native::attachment_outbox_crash_tests`覆盖队列enqueue提交前后退出57、精确材料恢复。现有UI队列源码测试新增返回晚于会话变化与未知enqueue保留文件。真实文件发布→FFI→队列→上传→消息ACK的组合中断和磁盘空间不足仍需执行，不能将分层测试存在认作全链路通过。

## 安全码与竞争初始Welcome新增边界（待执行）

`native::contact_safety::crash_tests`首次pin/显式更换验证根在pin后及提交前后退出60，长度超256拒绝且原状态保留。`native::initial_group_crash_tests`新增获胜Welcome替换本机失败初始组，在删除旧组、导入新组、提交前后退出55；检查待提案/轮换/包消费与新组一起恢复。Portable同分支源码回归错误权限后原快照保持。全部未运行；不能代替重入损坏组、SQLITE_FULL或真实多设备排序。

## 设备校验写入回归（待执行）

`N/device_verification_crash_tests.rs`将目录过滤与群成员确认分别作为独立写接口，退出61；合成未建立pin的旧状态和第二pin SQL拒绝检查不留半信任记录。事务提交后群检查点与pin一起可见，目录过滤不伪造群检查点。未运行，不代表真实断电/全部SQL写点或其他provider通过。


## 2026-11-27：账号计划与成员刷新通知意图（源码，未验证）

chat在BeginAccountMutation同一CAS保存roster通知意图，后台恢复已授权计划后才枚举当前成员；避免仅在Complete之后入队造成跨存储中断漏通知。revision防旧计划清除新任务，conversation/target独立游标防跳过失败收件人，目标已发但ACK失败允许重复刷新。新增真实Mongo门控用例源码和HTTP假上游接续用例均未执行；实际进程终止、并发helper、OpenIM可靠通知丢响应仍待验证。

## 初始化与目录项持久性新增边界（2026-11-27，待执行）

`native::open_crash_tests` 首次建库与旧搜索迁移：provider 前/后、schema、signer、identity、before-commit/after-commit（旧库不走新 signer/identity），退出63。原身份、历史、待发草稿和搜索版本共同检查；只操作临时夹具。`media_file::crash_tests` 增加 published-unflushed：目录刷盘前完整文件可见但不能据此 ACK 耐久；正常路径目录 sync_all 之后才成功。新增源码未格式化验证/编译/运行，不替代内部迁移每SQL注入、SQLITE_FULL、OPFS quota或真机掉电。

## Native 重置草稿引用保护（2026-11-27，仅源码）

local-archives.native 使用 account-reset-draft.native 的 withAccountResetDraftRead，与所有草稿写入共享exclusive顺序；档案锁→草稿锁，草稿修改不反向获取档案锁。该回调只能读取草稿并处理档案，不能重入草稿修改。仍被未完成reset引用的旧/新设备不列为可删除，坏草稿使删除失败且保留原文；已有删除意图不自动重试。新草稿建立前核对活动设备指针，拒绝退休设备旧回调。新用例未执行；本机真实Keychain/退出/重开与并发验收仍缺，源码不构成保留已验证的证据。

## 恢复码 FFI 入口补充（2026-11-27，仅源码）

bindings_recovery_tests.rs 新增3个入口，覆盖真实SQL INSERT ABORT后的零pin/零设备、解除故障重开重试、成功重开/精确回执，以及错误恢复码/签名/封装/版本和已有设备冲突。用例走 NativeEngine 工作线程与真实恢复码解封代码，不是mock成功；但目前未编译、未执行。没有覆盖生成的Swift/Kotlin桥、原生Keychain与数据库跨存储掉电，不能把入口源码存在作为已通过证据。

## Native 配对调用方时序（2026-11-27，仅源码）

本机调用前/网络与FFI异步返回后复查会话；批准密文前后本机版本一致，finish持有输入快照。迟到安装保留旧库而停止后续发布，未知注册响应仍用已有resume路径，不重装/擦除。新增6项Jest源码未运行，不等同于跨进程或真实配对验收。

## Native 注册/补包生命周期（2026-11-27，仅源码）

共用会话快照固定身份和令牌；Native补包任务按engine与server/user/device隔离且不能复用失效owner。旧任务收尾只删除自己，新会话不继承其成功/失败信号。本机注册前后、HTTP返回与补包ACK周围增加current复查；不删除旧库或未确认密钥包。15个相关源码用例未运行，平台真实跨存储退出/网络未知结果不由mock替代。

完整发布/恢复/撤销的会话快照从操作入口开始，迟到本机签名或恢复不拿新凭据发布，迟到网络回执不ACK；相关4个新增用例未运行。没有自动回滚/删除已落盘旧身份或撤销草稿。

## 已安装登记的页面接续（2026-11-27，仅源码）

account.native共用publish/resume服务统一恢复码、配对与设置重进后的发布，不重新安装本机密钥；后台状态为restore时设置页尝试本机已存登记，失败保留原状态/档案入口。新6个服务/UI用例未运行，未知网络结果、重开、撤销和查询后换钥仍需真机。不能以重发公开证书的源码证明跨端恢复已完成。

## 已确认撤销的Native重连接续（2026-11-27，仅源码）

pendingDeviceRevocations原生排除自身；共用服务只重放持久目标，HTTP确认后才ACK，失效会话/失败目标保留。重连先检查active、本机登记；设备页刷新和换钥前置共用同入口，无轮询。新增10项源码未运行，真实服务端未知结果、跨设备换钥及本地事务不由替身替代；旧库与换钥屏障未删除/解除。

撤销重放位于已确认身份/换钥之后、密钥包补充之前；独立补包故障不能阻止这次已确认撤销先行发布/ACK。普通登记同步及换钥恢复的2个顺序断言仅源码，未运行。

## Web/macOS 换钥恢复与待确认撤销（待验证）

确认本机换钥及接纳另一设备版本后，待确认撤销应在补包前发布。新增 account-rotation.test.mjs 两个源码用例未执行：补包失败前撤销已 ACK；撤销响应丢失时目标保留、包准备未开始、已确认换钥不回滚。需另验另一设备版本接纳、重开账号后的精确重试，以及实际 OPFS/服务端幂等。不得将 mock 顺序当作真实跨端通过。

## Web OPFS 真 Worker 终止入口（未执行）

操作说明见 `example/qa/e2ee-opfs/README.md`。真实 SQLite/OPFS COMMIT 前后终止与重开，核对快照和记录新增/删除，共两项；源入口已补，资产生成、浏览器执行与记录均缺。静态服务四个源用例未执行。没有新增产品故障命令，也不读取/删除产品历史。此项仅覆盖公共存储事务，不替代逐MLS命令、Electron keyring、OS掉电或磁盘满。仍服从验证窗口与全机串行限制。

同日扩展：QA入口还直接执行真实WASM/state-session的prepareAccount、acknowledgeRecoveryCode和confirmEnrollment，各COMMIT前后中断，共六项（总八项）。重开检查快照摘要、身份/证书、阶段、恢复码可见性和登记重复确认。所有场景仍未执行；其他MLS命令、产品RPC/网络及系统故障继续待补/验收，不得用八项替代全部接口。

同日再扩展：signDeviceRevocation和acknowledgeDeviceRevocation各提交前/后中断，共四项，总十二项；验证待重放目标、uploaded标志、签名/时间戳精确重试和ACK后保留换钥屏障。源码尚未运行，不发送真实网络撤销，不证明真实群成员已移除。

同日KeyPackage扩展：普通/备用包准备及上传确认各提交前后中断，新增八项，总二十项源入口。准备成功后的重开须返回原公开包字节（临时witness摘要比对），准备未提交不能保存半批；ACK前原批待上传，ACK后不重复列为未上传。未执行，无真实网络上传；不能代替服务端上传回执丢失或全部MLS接口验收。

## 双端真实WASM群聊中断入口（源码，未执行）

OPFS QA新接九个群命令、各提交前后，共18项；总38项源场景。使用两个/三个独立加密测试库，检查初始群提交/接受/取消/Welcome、成员新增/移除、自更新、远端应用和取消待更新的快照/精确字节/成员/epoch；接续后比较派生群钥，移除成员必须无法导出当前钥。QA不调用真实服务端，不能证明授权、CAS、取消栅栏、在线/离线应用收发或性能。全部待生成/执行，操作说明见example/qa/e2ee-opfs/README.md。

## 双端消息WASM/OPFS中断入口（源码，未执行）

QA消息enqueue/encrypt/acknowledge/receive各COMMIT前后，共八项，总46项源场景。核对真实records与快照共同恢复、原密文精确重试、ACK/重复接收不变，随后真实解密下一条与反向回复。地址派生在种子阶段完成，正文不离开Worker。没有执行、真实SDK网络发送或跨平台证据；所有场景与服务边界4用例继续排队。

## 恢复设备/账号换钥真WASM中断入口（源码，未执行）

restoreAccount、prepareRotation、confirmAccountRekey、applyAccountKeyShare各提交前后，共8项，总54项源场景。使用独立同账号两库、Worker内恢复码和加密阶段夹具；检查精确证书/计划重试、原设备/身份保留、旧钥版本和屏障，换证后实际推进MLS并解密旧epoch/双向新消息。尚未运行，不调用真实服务端或云备份迁移。运行清单为example/qa/e2ee-opfs/scenarios.mjs，仍须先释放串行验证窗口。

## 2026-11-27：备份分片准备与确认的真实存储中断入口（源码，未执行）

OPFS QA新增prepareHistoryUpload与acknowledgeHistoryUpload各COMMIT前后中断，共4项，当前29个操作、58项源场景。准备场景通过真实prepareWorkerHistoryBackup选择记录，仅在实际封装接口返回后启用中断，不截断前置计划读取。重开核对待上传元数据与密文记录、精确重试、错误回执不改快照、确认游标及重复ACK幂等；合成消息原历史保持可读取。

确认分片不等于整份备份完成，也不删除本机历史或既有密文分片。此入口只使用本机合成回执，不接对象存储、不证明云发布、迁移或物理清理通过。四项与现有全部场景均未生成/编译/运行；8081保留，验证继续排队，无提交、推送或部署，整体未完成。

## 2026-11-27：群解散的真实存储中断入口（源码，未执行）

独立OPFS QA新增dismissConversation在COMMIT前/后的两项中断，共30个操作、60项源场景。合成库包含目标会话的两代MLS组、前缀相近的无关群、一条已确认历史与一条待发草稿。重开检查目标群库存和密钥整体保留或整体失效；提交后旧代数和新代数均须明确返回GroupRetired，不能重建或导出当前钥。重复解散保持快照，无关群密钥不变。

原历史通过真实readWorkerHistory投影读取，草稿与pending仍保留；没有删除旧库或真实账号内容。该入口不代替真实群解散推送、离线库存接续、平台掉电及UI验收。60项及静态服务用例均未生成/编译/运行，验证继续排队，8081保留，无提交推送部署，整体未完成。

## 2026-11-27：附件断点续传的真实存储中断入口（源码，未执行）

OPFS QA新增beginAttachment、sealAttachment、finishAttachment及附件描述outgoingMessage/enqueue四操作的COMMIT前后中断，共8项；当前34个操作、68项源场景。复用真实runWorkerAttachment与WASM/OPFS，前置地址读取不启用故障，只在目标变更后、真正提交边界终止。重开核对任务/分块/入队记录与快照共同恢复；已提交任务复用storageId，同输入重封装返回同密文，更换已提交分块明文必须返回Message且保持状态。

确认同一URL幂等，不同URL必须拒绝且不替换原确认；重复入队保留同一描述记录。附件密钥、nonce、正文和包含正文摘要的本机分块头不离开Worker；仅合成公开进度或加密分块作临时见证，不进入报告。只用单块合成文件，不访问对象存储，不证明缩略图/多块/实际SDK、断网或媒体播放已经通过。

68项及静态服务用例均未生成、编译或运行，验证继续排队、8081保留。原生/Web退出会话保护19项新增回归也未运行；无提交推送部署，整体未完成。

## 2026-11-27：新设备历史导入的分页中断入口（源码，未执行）

OPFS QA新增beginHistoryImport、applyHistoryImport中间页和最终页各COMMIT前后中断，共6项，当前37个操作、74项源场景。源设备产生并确认17条实际MLS消息，用真实备份封装；同账号另一独立设备通过恢复码建立相同账号备份钥，不复制旧MLS组状态。恢复码只留在Worker内，不写入阶段证据或报告。

重开核对缓存密文、pending/count/next、逐条真实历史投影与认证回执一致：第一分页16条不标记完成，最终1条持久化后才能verified。提交前篡改密文必须返回Message且保持快照；恢复接续、完成后重放不改快照，源设备仍保持原状态。仅本机合成密文流转，不进行云下载、真实恢复、备份删除或旧库清理。

74项和服务用例均未生成/编译/执行；原生/Web会话保护与通话竞态用例也未运行。真实存储故障、分页规模/证据流、四端/性能/安全验收仍缺；8081保留、验证排队，无提交推送部署，整体未完成。

## 2026-11-27：退出屏障和备份策略的真实存储中断入口（源码，未执行）

OPFS QA新增setHistoryPolicy(false)、completeHistoryBackup、prepareLogout、acknowledgeLogout各COMMIT前后中断，共8项，当前41个操作、82项源场景。合成库预留已确认历史与未发草稿；备份完成场景先用真实封装及本机合成回执覆盖历史，提交前不出现完成标记，提交后检查版本与时间。

退出检查准备状态、精确签名/时间戳和uploaded标志一起恢复；已准备退出必须拒绝新的包准备，错误ACK返回Identity且快照保持，正确ACK与准备请求可原样重试。历史及草稿记录整个过程保持。仅测试本机屏障，不执行真实账号撤销/退出、云上传或档案删除；本机合成ACK不是服务器已接受的证据。

82项与服务用例全部未生成/编译/运行，四端与安全验收仍缺，8081保留、验证排队，无提交推送部署，整体未完成。

## 2026-11-27：群恢复屏障与代数激活的真实存储中断入口（源码，未执行）

OPFS QA新增quarantineGroup、prepareGroupRejoin、quarantineUnrecoverableGroup、activateGroupGeneration各COMMIT前后中断，共8项，当前45个操作、90项源场景。以两个独立真实WASM成员为夹具，核对隔离标志、当前代数、重入签名/nonce与快照原子恢复；不完整的全员失效证明不得隔离，已提交的重入请求按原签名重试。旧群分别按GroupRejoining或GroupRetired拒绝继续导出钥匙。

恢复检查接续创建双方同一新代数组，确认新群派生钥一致、旧代数两端均被阻止、原本机历史保持；激活重试不改快照。该入口只证明本机合成状态的待执行断言，不调用真实服务端generation CAS/全员授权、presence或网络重入，不替代这些验收。

90项及服务源用例均未生成/编译/运行；本轮所有产品修复回归也未运行。8081保留，验证继续排队，无提交推送部署，整体未完成。

## 原生恢复的长清单接续（2026-11-27，源码未验证）

新增history-restore-scan.ui.test.ts四项源码，核对100页之后仍能以后台4页预算续扫；只有尾部未知分片导入后才返回complete:true。后页网络失败保留持久收据并重置内存扫描，下次去重重扫；账号变化不得导入后页或报告完成。这些mock不覆盖真实掉电/SQLCipher/对象存储，也未执行。无旧库或草稿删除行为。

## 原始encrypt与正常发件箱的区分（2026-11-27，源码未执行）

N/raw_encrypt_crash_tests.rs::raw_encrypt_ratchet_recovers_without_fabricating_an_outgoing_receipt补两个子进程场景。直接encrypt的丢失返回不会保存可重发wire，也不应产生业务ACK；提交后下一条正常发件箱消息可能跨过一个发送generation，接收方仍须成功认证解密。提交前则provider持久状态应完全回滚。已有历史/FTS/证据/待发草稿及回执必须保持，release无故障钩子。两场景未运行；不等于FFI、移动端kill、每条SQL或掉电验收。
