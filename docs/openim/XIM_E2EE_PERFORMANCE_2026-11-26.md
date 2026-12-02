## 当前执行：内置磁盘千提交单轮26.64秒，Web/桌面最终队列运行中

job93内置SSD独立对照完成，最新权威档案绝对路径/private/tmp/xim-offline-internal1/cases/browser-result-lgbCSG，继续F942ul原群的1000次新提交。相同正常Worker及编译图，代码未改：同步24273.555ms，完整边界26635.741ms，单轮低于30秒。原历史第2页恢复、新消息/双向收发、再次重开及有限标记扫描通过，自有浏览器和服务全部停止。根复核证据offline-internal1-reviewed1.json。外置SSD33.86秒失败保留；不可混合不同存储环境作P95，也未完成正式100样本采样。


## 当前执行：按需摘要真实存储通过，千提交完整33.86秒仍未达标

job91已完成且ownedBrowsersStopped/ownedServicesStopped均为true。正式Worker manifest 0d4f0516dcc2461d33e2e635980614100935b8629ffc6e438baa3b3e055eb3c3：浏览器140/140、桌面140/140，Keychain重开一致。原群连续推进1000个新提交，F942ul同步31463.605ms，包含持久化及双向收发探针33860.822ms，单轮30秒目标失败。功能成功不代表性能通过，也不是100轮P95。证据lazy-digest-perf1-reviewed1.json和lazy-digest-storage-reviewed1.json。


## 最新：千提交完整追赶34.38秒未达30秒

TRUNCATE/EXTRA产品Worker、原群1000新提交OpxlAe：sync31800.920ms；控制端开始拉取到最后持久化epoch并完成双向探针34384.631ms。功能/分页旧历史/重开/清理通过，完整耗时仍未达标，不是正式100样本P95。此前34.1秒只测sync，不可与完整耗时混比。对应真实browser140+desktop140存储故障和Keychain重开通过。下一步独占锁仅私有100提交诊断，不据此改已验证产品或宣称完成。

## 最新实测：万条换钥单轮53.1秒；千提交追赶单轮34.1秒

当前WASM/Worker的D0fhZV版本20→21迁移53108.728ms，17轮真实双向并发往返，原10000条历史在前/后/进程重开三次摘要一致，旧版本完全退休，浏览器与服务清理确认。协商256条只读备份批次（旧core继续64）及100ms成功调度已通过定向源码与真实提交前后中断验证。该轮只是loopback单轮<60000ms；没有Wi-Fi100样本P95结论。证据physical-ios/backup-page256-perf1-reviewed1.json。

同一最新产物原群titZ1F的1000次新提交追赶功能通过，34118.220ms仍>30000ms：applyUpdate累计24810.385ms，message/pull累计7500.075ms，1000个真实提交/11次commit拉页，后续双向收发、原历史、进程重开和清理通过。保留旧JPo7QR的33196.310ms失败，不用新结果覆盖。当前仅准备独立测试产物阶段计时，不将诊断100提交或测试桩当正式验收。证据physical-ios/offline-current1-reviewed1.json。

正式冷列表基线差值、300设备群在线收敛、千提交100样本、万条Wi-Fi100样本均尚未完成；不得把这些单轮功能结果或已通过的核心文字/大群成本扩大为全部七项性能通过。

## 2026-11-29：正式 WAL 源码真机核心性能与中断回归通过

原生引擎启用加密WAL并验证FULL同步，未采用NORMAL/OFF。257项宿主release核心测试通过；已通过且源码未改动的百万步portable模型单独保留原证据，不重复计入本轮。早先debug全量运行在进入重复模型时主动结束，不能记为全量通过。新增升级夹具最初漏v:1导致搜索按规则跳过，修正夹具后断言通过，生产搜索规则没有放宽。

正式源码无诊断计时插桩的Android physical-text-performance2：各100条，encrypt P95 1.107ms、decrypt P95 1.171ms，全部正确且低于10ms。physical-large-performance1：1000叶认证群、100次不同self-update接收持久化，P95 103.681ms、最大117.140ms，提交均82877字节，全部epoch/成员/exporter核对通过。该大群场景仅两个引擎，不证明1000台在线同步；文字只测Rust/SQLCipher，不测JSI/UI。

physical-core-wal1在同一Android真机运行257项release核心回归通过，包括真实SQLCipher事务与子进程中断恢复；单独QA目录与合成数据，不读取个人应用库，不代表App/Keystore/JSI、逐SQL故障或物理掉电验收。完整证据在physical-text-performance/；原失败、诊断副本和对照样本全部保留。

四项其余正式性能（冷列表、群在线收敛、千提交追赶、万条Wi-Fi换钥）和应用侧耗时仍未通过；四端最终产物正准备纳入登录失效绑定保留及本次WAL修复。Android手机目前仍为旧QA12，尚未装入WAL原生库，不将独立核心测试称为手机App已升级。Release门控关闭，无提交推送部署，全部需求尚未完成。

## 2026-11-29：Android 真机文字性能瓶颈与 WAL 修复验证中

原实现physical-text-performance1各100次：加密P95 23.984ms、解密26.907ms，均未达10ms，正确性全部通过，失败样本完整保留。独立源码副本physical-text-profile1将事务内工作与commit拆分，200条含验证调用统计：加密work/commit P95约7.26/16.84ms，解密8.32/21.60ms。此诊断统计不替代原100次性能序列。

独立副本physical-text-wal1使用WAL+FULL，各100次加密P95 0.850ms、解密0.742ms，正确性全部通过。正式源码现增加storage_mode::configure，读取WAL结果并核对synchronous=2，不使用NORMAL或OFF。新增回归旧实现确实以delete!=wal失败；验证升级后身份/历史/草稿保留、WAL未出现合成正文标记、错误数据库钥拒绝、重开保留。完整Rust回归wal-storage-full1正在执行，正式源码无诊断计时器的physical-text-performance2尚未执行，故尚不记为正式性能修复已验收。

SQLCipher的WAL页加密及SQLite FULL同步依据：[SQLCipher设计](https://www.zetetic.net/sqlcipher/design/)、[SQLite同步配置](https://www.sqlite.org/pragma.html#pragma_synchronous)。现有旧备份钥退役路径已包含secure_delete及TRUNCATE checkpoint；现有档案删除路径在关闭engine后处理db/wal/shm。仍须跑中断、退役回归及最终移动产物。此次只操作独立合成数据库，不读取个人应用库；无提交推送部署，完整七项性能及全需求尚未通过。

## 2026-11-27：小规模真实云迁移延迟修复

chat后台清理优化后，真实Web/chat/MinIO一轮从发起换钥到迁移complete约5920ms，新分片2片共3889字节；旧版同规模记录需303个约1秒步骤。当前随机上传租约归属、在途保护和真实删除回执仍有效。证据见 `evidence/2026-11-27-e2ee-validation/cleanup-latency/`。该数据不是10000条消息、100轮P95或并行收发性能，七项完整门槛仍未通过。

## 2026-11-27：1000设备宿主核心采样完成，整体性能验收未完成

`host-large-commit-1`使用100个合成账号、每账号10个真实认证设备，100次真实MLS自更新接收提交全部成功：P50 47.83ms、P95 50.18ms、最大54.82ms；每次提交82877字节。运行环境为macOS 27.2.1 arm64宿主、Rust release及SQLCipher，来源摘要与逐轮证据保存在`evidence/2026-11-27-e2ee-validation/host-large-commit-*`。仅两个SQLCipher引擎保持打开，不证明1000台设备在线或网络传播，也不代表Android真机/JSI性能。

离线报告该单项timingPassed=true，但仍缺其余六组，所以整体timingPassed=false、报告命令按设计退出1。不能把单项通过写成整体验收通过，不能删除失败/不完整状态。当前用户无Android真机；模拟器功能和宿主采样不能填写真机栏目。

# XIM E2EE 性能采样与判定

状态（2026-11-27）：**真机七组性能尚未采样；判定器、记录器与设备驱动逻辑回归已随1169项Node套件通过，QA采样目标严格编译通过**。用户已开放串行验证窗口，暂无Android真机；独立模拟器/宿主只作功能或核心成本验证，不替代真机性能。下文“未执行/排队”保留为源码阶段历史，当前执行证据以验证日志最新记录为准。依据 2026-11-26 重新读取的[原设计 §15](https://claude.ai/artifact/9MCE2WjBqwSEssFwzWVd7p#1ed28cad-35a5)，不是另定性能目标。

## 原设计门槛与采样边界

每项恰好记录 100 次，按升序第 95 个值取 P95，同时保留 P50、最大值、失败数。不得删掉失败/慢样本再补齐 100 次；失败后修复应重开一个完整轮次，旧轮次也留存。不同设备、构建、网络或场景不得混在同一组。

| scenario | 输入规模 | 起止点 | 原设计门槛 |
| --- | --- | --- | --- |
| text-encrypt | 中端 Android，单条文字 | Rust 加密操作开始到返回；另记 JS/FFI 端到端耗时，不混入此列 | P95 <=10ms |
| text-decrypt | 同一 Android，单条文字 | Rust 解密操作开始到返回；须是真实新密文，不能走历史去重命中 | P95 <=10ms |
| cold-list | 本机 10000 条消息 | 冷启动开始到会话列表可见可操作；加密与原明文基线使用同设备、同数据规模和同起止定义，交替采样 | 每轮 elapsedMs-baselineMs 的 P95 <=200ms |
| group-add | 99→100 人，加入前 300 台设备（见下方口径） | 发起成员变更到最后一台在线设备确认新 epoch；不止发送端 HTTP 返回 | P95 <=2000ms，所有在线设备确实推进 |
| large-commit | 1000 台设备 | 客户端开始处理提交到持久提交完成；另记录线上的真实提交字节数 | P95 <=1000ms，**每次**提交 <=262144 字节 |
| offline-catchup | 待补 1000 个提交 | 离线设备开始追赶到最后提交持久化、可继续收发；包含拉取和按序应用 | P95 <=30000ms |
| backup-rekey | 10000 条消息，Wi-Fi | 发起换备份密钥到全部新分片确认和迁移完成；同时运行收发场景 | P95 <=60000ms，期间收发不卡 |

`group-add` 的口径采用 **加入后 100 人**：§14 明确最大 100 人，因此准备 99 人/300 台设备，再加入一位有效账号；不得为满足 §15 的口语表述而放宽产品人数限制。记录新账号的设备数，参与计时的是变更后所有在线目标。context 的 members 是加入后人数、devices 是加入前设备数。此为结合容量限制的验收解释，须在实测记录中明确，不能隐去或以脚本证明实际群规模。

文字字节长度、消息结构、存储完成是否包含在 Rust 操作内、设备型号/OS、release 与诊断开关、源码/依赖/产物摘要、网络条件、基线构建，均随该轮次记录。冷启动基线不能通过给当前加密应用增加明文回退来制造；使用隔离 QA 数据与已有基线构建。未取得可比基线就保持未判定。

脚本检查的是数字和显式正确性信号，不能证明这些起止点真实采集，也不能证明“不卡”有足够证据。须附脱敏性能轨迹、发件箱/接收完成时间及人工体验记录；敏感正文和密钥不进入性能文件。原设计没给帧耗时硬阈值，此处不自定通过线。

## 输入与离线报告

`example/scripts/report-e2ee-performance.cjs` 不启动应用、网络、构建或基准测试；只读取已有测量 JSON，拒绝 >1MiB 或非普通文件。执行仍排队。格式如下（只展示一行，实际每组必须 run 1..100）：

```json
{
  "schema": 1,
  "series": [{
    "scenario": "text-encrypt",
    "context": { "platform": "android", "messages": 1 },
    "samples": [{ "run": 1, "elapsedMs": 7.2, "ok": true }]
  }]
}
```

上述示例故意不填假数据凑满次数，作为实测输入会被拒绝。每项 context 必须与下表完全一致；额外字段拒绝，设备/版本等溯源信息放旁边独立记录文件，不混入数据。

| scenario | context | 每行额外字段 |
| --- | --- | --- |
| text-encrypt / text-decrypt | `{"platform":"android","messages":1}` | 无 |
| cold-list | `{"messages":10000}` | `baselineMs`：同轮基线，非负毫秒 |
| group-add | `{"members":100,"devices":300}` | `onlineDevices`、`advancedDevices`：在线目标数与确认新轮次数，两者相等才合格；须记录所有在线目标，不能人为缩小集合 |
| large-commit | `{"devices":1000}` | `commitBytes`：真实提交大小，零或超限失败 |
| offline-catchup | `{"commits":1000}` | 无 |
| backup-rekey | `{"messages":10000,"network":"wifi"}` | `messagingResponsive`：附证据的并行收发结果，不能默认填 true |

每次操作失败/超时时仍记录到失败时的 elapsedMs，`ok:false`；该轮不能通过。只允许有限非负数和严格布尔值，重复/漏 run、少于或多于 100 次、重复 scenario、未知字段均拒绝。

窗口释放后，在 example 目录分别执行：

```sh
node --test --test-concurrency=1 scripts/e2ee-performance.test.cjs
node scripts/report-e2ee-performance.cjs /absolute/path/measurement.json
```

测试源码也已纳入 `yarn test:openim`。退出码 0 仅代表全部七组的计时条件满足；1 表示缺项或失败；2 表示输入无效。输出 `timingPassed` **不是全需求通过、安全通过或可发布**。当前没有任何实测 JSON 或成功报告；下面的文字采样源码已补，尚未编译/运行，其余场景采样与应用计时接入仍需补齐。


## Android Rust文字采样源码（未编译/未运行）

`example/modules/xim-e2ee/examples/measure-text.rs` 是显式 `qa-benchmarks` feature 下的独立 Cargo example；普通客户端/绑定构建不启用。运行入口拒绝非Android目标与debug构建。没有新增生产FFI、远程测试入口、明文回退或应用页面。

- 每组建立独立的真实证书/MLS双设备会话和SQLCipher库；私钥随机生成，只在进程内，输出不包含钥或正文。合成文本为64个ASCII字符，JSON结构与消息ID长度固定。每组100条，每条ID唯一，解密不会命中此前历史。
- 加密计时从 `encrypt_outgoing` 进入到返回，包含本地事务提交；预先入发件箱、对端解密正确性检查、ACK和结果文件写入均不在计时内。解密从 `decrypt_for_account` 进入到返回，包含认证、证据、消息/索引写入和提交；密文准备和正文比较不在计时内。时钟为单调 `Instant`，零预热样本，不能事后丢弃前几条慢记录。
- 只接受**绝对路径且尚不存在的新目录**，拒绝复用；不删除文件、不打开应用已有库。每组库是不可恢复的合成夹具，不给测试人发登录凭据。真实来源hash/设备描述记录在旁边元数据，仍须人工核实，不是程序自证设备档次。
- 每条样本同步追加到 `samples.jsonl`。失败停止该轮，保存已有样本和 `status.json`，不补齐、不覆盖，也**不产生可送入判定脚本的 measurement.json**。只有两组完整成功才输出 measurement.json。I/O失败或进程强杀可能留下不完整日志，缺少完整status/measurement必须视为未完成。
- 即使文字两项通过，其余五项仍缺失，完整判定必须失败。该程序在Android上测真实Rust/SQLCipher核心，不覆盖JS/FFI排队、实际应用调度、冷启动UI、网络和多机同步；必须另补应用轨迹与其余采样。

窗口释放后先按已有Android Rust/NDK/OpenSSL交叉编译流程配置同一ABI、同一依赖锁，再以 `--release --features qa-benchmarks --example measure-text --target aarch64-linux-android` 构建。此处仅说明参数，不代表交叉编译配置或产物已就绪；不要现在执行。不能拿宿主构建伪装Android结果。

设备上程序的三个位置参数为：`新的QA绝对目录`、`本次源码及依赖清单的SHA-256（64位hex）`、`设备型号及OS描述`。使用经审阅的合成QA存储位置。保存二进制摘要、源码/依赖清单、NDK工具链和运行条件，取回输出后再运行既有离线报告脚本。所有采样/构建仍必须串行，8081限制未解除。


## 应用侧Native调用耗时（源码已接，未运行）

沿用现有 `EXPO_PUBLIC_OPENIM_ENTRY_TRACE=1` 诊断开关，`openim.ts` 的 `encryptOutgoing` / `decrypt` / `decryptForAccount` 调用通过 `crypto-diagnostics.ts` 输出 `[E2EECrypto]`。字段只有进程内样本序号、encrypt/decrypt、单调毫秒、成功布尔值和固定 `boundary: native-call`；没有消息/用户/群ID、正文、密钥、错误详情。未开启时直接返回原Promise，不读取时钟、不输出。

这是**JS发起到原生调用Promise返回**，包括FFI/队列/JS调度；接收还可能命中已有历史。它与上面的Rust核心、全新密文样本不是同一个指标，不能混成10ms门槛数据，也不证明UI已完成渲染。时钟不可用/倒退时不伪造时间；日志失败不改变成功结果或原有异常。定向Jest源码检查这些性质，尚未执行。

## 1000设备提交核心采样源码（未编译/未运行）

`examples/measure-large-commit.rs` 同样只在 `qa-benchmarks` 下编译，拒绝debug/wasm；允许原生宿主或Android执行，但元数据记录真实OS和架构，不能把宿主结果算成目标设备数据。三个位置参数与文字采样相同，只创建新的绝对QA目录，不删除或复用应用数据。

合成100个账号、每账号10台设备。每个账号共享自己的随机AMK/SSK/BK，每台设备独立注册、签名/加密钥、证书和一次性包。用现有初建和最多100台一批的成员加入路径形成1000叶组，发送端/接收端验证完整目录；只保持这两个引擎打开。其余叶不是在线客户端，不宣称所有成员接受了100次提交。

100次self-update各生成不同提交；计时从接收端 `apply_self_update` 进入到SQLCipher提交后返回。提交生成/发送端接受、事后epoch/1000成员/exporter检查和结果写盘均不计时；每次保存真实MLS提交的 `commitBytes`。失败或准备不完整均不产出完整measurement.json；不得重试补齐、丢掉慢样本。已有判定器仍检查P95≤1000ms且每个commit≤256KiB，只含这项的报告仍因缺其他六项失败。

该入口支持审阅核心落盘成本，**仅覆盖self-update，不能据此验收新增/移除批次的最坏情况、FFI、UI、真实后端排序或1000端在线收敛**。这些需平台联调记录补齐。生成夹具是重任务，必须等验证窗口后与其他任务串行运行，禁止现在启动。按相同已审阅工具链/锁文件使用 `--release --features qa-benchmarks --example measure-large-commit`；Android另按既有NDK配置指定目标，未构建就没有可用程序。

## 应用侧离线提交追赶诊断（源码已接，未运行）

`EXPO_PUBLIC_OPENIM_ENTRY_TRACE=1` 时，原生/Web 的真实提交同步函数通过 `commit-diagnostics.ts` 记录 `[E2EECatchup]`：进程内sample、provider、已提交commits数、maxCommitBytes、elapsedMs、ok和固定边界标签。计时包含请求/分页、前轮消息持久化和屏障、MLS应用与持久提交；不记录任何业务标识、密文、正文或异常。只有已完成apply才计数；失败样本保留部分计数，无变更成功不输出。

此诊断不是完整性能报告：按收到消息的目标epoch停止的局部调用和真正追平尾部的调用必须通过QA操作轨迹区分；只看commits=1000不能证明之后恢复收发。验收须在同构建/同网络的隔离QA会话准备真实1000个提交、按完整追平入口执行，并记录接续收发成功。所有100轮保留，包括错误/慢样本；诊断本身不得作为自动通过依据。现有Node/Jest千轮调度用例仍为mock且未执行。

## 批次调度检查（源码修复，未采样）

发现自动备份work返回true未被调度器使用，原每4片后固定等到一分钟窗口。现剩余批次间隔1秒串行继续，false保留低频到期检查，失败等待活动提示。新增定时器用例未运行；该间隔不是新的性能门槛，也不能据此声称Wi-Fi10000条迁移或收发响应通过。完整轮换迁移后台接线已补源码；Native每批4片覆盖旧版恢复、新版上传和迁移收据补读，元数据重扫仍保留每版本100页上限，不代表总耗时有界。手动换钥/收到新钥后的本机唤醒源码已接，实际延迟未测；原生长库存扫描已补每批4页内存续传，失败/库存变化/扫描完成后复查，真实调度与实测继续待办。

## 自动迁移跨批次诊断（源码已接，未运行）

`history-diagnostics.ts`通过原诊断开关输出`[E2EEMigration]`。每行仅`sample/provider/phase/batches/elapsedMs/boundary`，边界为`automatic-migration-lifecycle`；同owner及版本从首个可执行后台迁移批次跨恢复、上传、等待钥与远端清理保留同一sample，`complete`在清理确认后才产生。failed/interrupted/superseded均为未完成尝试，崩溃没有终行也不得填成成功。普通备份与未开始迁移不自行造成功样本。

关闭开关不读时钟、无新增定时器；时钟异常放弃该样本，日志异常不改变原操作结果。Native在dispose、Web账号owner在退出/关闭时结束未完成样本；账号重置和版本/数据库替换不拼接成一条成功记录。对应源用例未运行。

此诊断包含批次间等待，但起点晚于用户发起换钥；不能直接转换为§15 backup-rekey样本。需另记换钥请求起点与首次批次间隔、完整10000条库存、Wi-Fi条件、并行消息收发与交互轨迹。没有实测文件，当前不生成数值或通过报告。

## 冷启动与全在线群加入的现有边界缺口（源码审阅，未验收）

`ChatListScreen.homeLaidOut`在离线空态/错误页面也可调用markReady，`SessionGuard`的15秒“继续”同样调用它，之后还存在RN/原生启动层退场帧。因此markReady不是cold-list成功终点，也不是原生进程启动起点。不可只用该布尔值或JS模块初始化到markReady的耗时填入冷启动指标。实测需要设备侧进程启动时间、成功会话数据状态、原生启动层已退场及列表可点击证据，并用同边界的既有明文QA基线交替记录；无基线则保持未判定。

`group-membership.native.publish`确认commit/send排序后只应用发送端自己的提交；`commit/presence`是选举当前轮提交者的有限在线挑战，证明的epoch是变更前状态，不能当成变更后全在线设备ACK。group-add不能在发送端HTTP返回、自己apply返回或presence设备数处停止计时。需要隔离QA编排保留变更前在线目标集合，从同一个控制端起计时，逐设备确认新epoch已经持久化并可收发后结束；不能拼接未校准的多机时钟。当前产品协议未新增用于凑性能指标的广播/轮询，真实多设备编排与100轮采样仍待完成。


## QA控制端观测接口（源码已补，尚未接真实驱动）

`example/scripts/e2ee-performance-observation.cjs`导出三个被动观测器，不启动应用、网络或计时任务；构造时从当前Node控制端的单调时钟开始。默认时钟不能由设备上报时间替代。回归源码可注入假时钟，但这些数据绝不能作为实测报告。

- `createGroupAddObservation({run,membersBefore:99,devicesBefore:300,addedDevices,generation,previousEpoch,onlineSlots})`：在用户动作前冻结全部在线目标（包括新加入设备），slot是1到300+addedDevices的临时QA编号，不是业务ID；加入设备数1–10。隔离此轮并发群操作，`published({generation,epoch})`必须是本次精确提交且epoch为previousEpoch+1（epoch传规范十进制字符串）。逐设备观察持久化并完成新双向探针后调用`acknowledge(slot,{generation,epoch,durable:true,canSend:true,canReceive:true})`。`finish()`缺任何目标即ok:false；完整时使用最后确认时间，不把之后写报告耗时算进去。不能用presence、SDK提示或自己提交成功代替远端证据。
- `createOfflineCatchupObservation({run,pendingCommits:1000})`：在开始实际拉取前构造；`complete({appliedCommits:1000,pendingCommits:0,durable:true,canSend:true,canReceive:true})`必须在尾部追平和新双向探针完成后调用。它不主动拉取，也不能把局部同步诊断当成该证据。
- `createBackupRekeyObservation({run,messages:10000,network:'wifi',keyVersion})`：在用户触发换钥前构造；发布确认后调用`published({keyVersion:旧版本+1})`，所有新分片确认及旧云对象清理完成后调用`complete({keyVersion,coveredMessages:10000,pendingChunks:0,cleanupPending:false,messaging})`。messaging包括sent/received/failures计数、responsive布尔值和observedFromStart/observedThroughCompletion；这些必须由全程收发/交互探针产生，不能以无报错或一次发送替代。任何缺失、失败或卡顿均令messagingResponsive:false，即使ok:true也不能通过既有报告判定。

每个观测器仅对应一个run；网络失败、超时或设备退出由驱动保存`fail()`的失败样本。group的`finish()`也可明确收尾不完整尝试。无终行/时钟不可用/进程终止必须保留为不完整轮次，不能编造耗时。畸形证据会抛固定错误并永久使该轮无法通过；之后收到合法证据也不洗掉原失败。持久化采样日志和原始轨迹由驱动负责，禁止只保留通过样本。

输出字段与原有判定器一致，归入相应scenario/context后仍需每项恰好100轮。模块只验证观测边界与计数，不能自证在线名单、消息数量、平台、Wi-Fi、探针正确性或存储真实提交。**真实设备控制适配、超时取消及落盘编排、冷启动OS时钟/启动层退场/点击成功与明文基线均仍待完成**；没有新增产品协议或绕过release安全门控。本轮仅新增源码及未运行单元用例。


## 串行采样与文件记录器（2026-11-27，未接真实驱动）

`collectPerformanceSeries`从`example/scripts/e2ee-performance-runner.cjs`导出，参数为`{directory,sourceSHA256,platform,scenario,driver,timeoutMs}`。directory须为父目录已存在的全新绝对路径，sourceSHA256为本次完整源码/依赖清单摘要，platform取android/ios/web/macos，scenario只支持group-add/offline-catchup/backup-rekey。默认单轮准备至关闭总超时300秒（允许1毫秒到1小时），它是资源收尾看门狗，**不是设计性能门槛**；实际耗时仍由前述观测器记录。

驱动契约：`driver.prepare({run,scenario,signal})`只准备隔离QA夹具，返回`{input,measure(observer,signal),close(signal)}`。input使用对应观测器参数（run由记录器固定，调用者不能覆盖）；measure在动作前已开始的观测器上提交真实证据，不能使用模拟结果。prepare/measure均不得遗留自己未跟踪的任务；prepare中途失败由驱动自行回收部分资源。close必须等待自己创建的浏览器/设备会话操作停下，只清理本次QA资源，禁止删除产品旧库、终止8081或其他会话。

每轮必须在close完成后才启动下一轮。同进程第二组被拒绝；**跨进程/跨Codex会话仍需遵守机器级串行规则，模块锁不能替代全机协调**。AbortSignal仅提出取消请求，记录器不会杀外部进程；若驱动不结束，会保留deadline事件并继续等待，不伪称已取消或启动后继轮次。

新目录包含manifest.json和逐行fsync的events.jsonl；事件只有run、固定phase/stage、timedOut和观测器允许的sample字段。不会写原始异常、设备/群/用户ID、凭据或消息。100轮全部形成成功观测且清理结束后才有measurement.json，status.json说明collection complete与本系列timingPassed；速度不达标仍完整保留100轮并返回失败判定，不删慢样本。任何失败提前终止并写incomplete状态，不能重新运行到同一目录补齐。崩溃、磁盘错误、缺status、无measurement都按不完整处理；若写measurement后状态写失败，也不能只拿JSON文件冒充成功采集。单系列结果不能满足全部七组验收。

本轮只有记录器和未运行用例，没有真实驱动或采样目录。sourceSHA256/platform与驱动提交的证据仍需外部核验；工具不会自证这些元数据。真实控制端适配、设备侧存储/收发证据和OS冷启动成对基线仍待实现/验收，不能据本节宣称性能工作已全部完成。

## 冷启动配对观测器与记录器（2026-11-27，仅源码）

`e2ee-performance-cold-list.cjs` 新增 `createColdListPairObservation`。`collectPerformanceSeries` 现接受 `scenario: 'cold-list'`，必填 `coldList: {deviceSlot, encryptedSHA256, baselineSHA256, datasetSHA256}`；摘要为 64 位小写 hex，加密/基线必须是不同产物。固定 10000 条消息，元数据写入 manifest。deviceSlot 只是控制器匿名序号，不是 UDID/设备名。

每轮 `observer.order()` 返回奇数轮 baseline→encrypted、偶数轮反序。驱动对每一侧依次提供：

1. `started(variant, evidence)`：`source:'os-process-start'`、`clock:'device-monotonic'`、同轮一致的 `clockEpoch`、OS 起点 `atMs`、`cold:true`、`release:true`、10000 messages、固定设备/数据/产物摘要。
2. `interactive(variant, evidence)`：相同 clock/clockEpoch、`dataState:'success'`、`navigationSucceeded:true`，以及 `dataReadyAtMs/listVisibleAtMs/splashHiddenAtMs/clickStartedAtMs/clickCompletedAtMs`。点击必须在成功数据和启动层退出之后；使用点击完成减进程启动作为这一侧耗时。
3. `stopped(variant, evidence)`：相同 clock/clockEpoch，`processExited:true` 和晚于点击完成的 `atMs`。另一侧只能在该证据后启动，跨系统重启不配对。
4. 两侧结束后 `finish()`；记录器自动拒绝不完整或异常配对。失败日志保留已知侧的耗时，缺失侧省略，不伪造 0ms，不能输出完整 measurement.json。

以上是被动契约，不会启动/安装/关闭任何真实应用，不会加产品明文回退。四端 adapter、设备侧可信起止采集与既有明文基线仍需实现/取得；驱动必须在 finally 清理自己启动的进程并响应 AbortSignal。单个源码测试使用合成时钟，不能被复制为真实样本。新增 `e2ee-performance-cold-list.test.cjs` 未执行，真实可用性、平台边界和 100 轮结果均未验收。

## Android 核心基准设备驱动（2026-11-27，仅源码）

`example/scripts/run-e2ee-android.cjs` 调用 `e2ee-android-runner.cjs` / `e2ee-android-transport.cjs`，把已经构建的 arm64 release 核心基准放到指定设备的全新合成QA目录执行。当前**未运行**；不编译、不安装App，不连接生产账号，不取回合成库或密钥，也不删除任何旧目录。它不是 cold-list / group-add / offline-catchup / backup-rekey 的真实应用驱动，不能把 Rust 核心耗时说成 UI/FFI/网络耗时。

只有用户释放串行验证窗口，并确认本机所有其他构建/高内存验证已停止后，才能运行。所需参数均必填：

| 参数 | 内容 |
| --- | --- |
| `--adb` | SDK adb 可执行文件的绝对路径 |
| `--serial` | 已确认的唯一设备serial，不能靠默认选择 |
| `--binary` | 审阅后的 measure-text 或 measure-large-commit arm64 release 二进制绝对路径 |
| `--binary-sha256` | 对上述构建产物独立计算并记录的64位小写SHA-256 |
| `--source-sha256` | 对准确源码/依赖清单计算的64位小写SHA-256，不是随意填入的版本号 |
| `--benchmark` | `text` 或 `large-commit`，与二进制对应 |
| `--output` | 父目录存在、该目录尚不存在的绝对路径；拒绝复用/补跑旧目录 |

驱动自行读取设备型号、系统和主ABI；仅支持 arm64-v8a。复制到本机输出目录的 sampler 校验 ELF/摘要，推送后再用设备 sha256sum 核对。主机清单只保存设备serial的摘要，原始serial不写入证据；工具不证明“中端机”档次或源码hash与二进制确实对应，这些仍需构建记录和人工核验。动态库或设备执行权限不匹配会成为失败，不能换宿主结果补齐。

本机临时目录的 `xim-e2ee-android-qa.lock` 防止本驱动重叠；它不覆盖其他脚本/会话。仅本任务持有且身份未变的锁，在远端退出明确后才可移除。远端运行目录记录在 host-manifest/锁中；shell在基准返回后原子发布 exit 回执。ADB失败但回执可读时据回执判断；缺失、损坏或断连无法读取时，host-status为 remote-exit-unconfirmed，并留下锁，不启动下一轮。**锁存在不证明进程仍活着，也不证明已经停止**：恢复设备连接后，应检查记录的同一远端任务与回执，不能按锁年龄、ADB退出或观测超时自动删锁重跑。

脚本不强杀远端，不设“超时后继续”的捷径。中断只标记取消并等待/核对退出；若终端被强制结束仍须处理遗留锁。明确退出后仅取回 `provenance.json`、`samples.jsonl`、`status.json`、`measurement.json`；失败时已有文件保留，主机status标 incomplete。来源字段、样本数和原始日志与报告不一致均拒绝。完整但速度不达标仍保留全部100次，报告 timingPassed:false，不重跑直到变绿。

`e2ee-android-runner.test.cjs` 的shell引用、摘要替换、退出回执、断连锁、取消、输出复用、日志一致性、慢样本和大群分支均为mock传输源用例，未执行。实际ADB行为、NDK产物/动态库、信号及断连恢复、真实样本仍须串行验收。成功也仅覆盖 text两组或large-commit一组；四端真实应用采样/冷启动基线仍待补齐。

### 设备侧互斥补充

除主机临时锁，启动前还以原子mkdir获取 `/data/local/tmp/xim-e2ee-qa.lock`，创建本任务随机名称的空子目录。这样即使主机锁丢失或换控制机，已有设备锁仍拒绝第二次上传/执行。host-manifest及主机锁记录deviceToken；不使用锁年龄自动接管。

明确退出后先rmdir自己的子目录再rmdir空父目录。退出未知不删除；释放请求响应未知不再尝试，以免在他人已接手后误删父目录，并保留本机锁。源用例新增四项，未实际执行。正常结果必须完成设备锁释放才能写host-status complete；失败/强杀后仍需确认原任务状态，锁不是进程存活或终止证据。本实现不删除采样结果/合成库，不终止设备上的其他进程。


## 2026-11-27：冷启动应用侧节点接线（源码，未验证）

原先cold-list只有被动证据契约；新增navigation/startup-observation.ts及诊断适配、Hook，接入ChatListScreen真实content-size/空态布局与行点击、SessionGuard已提交的产品遮罩状态/既有原生hide调用、ChatScreen选中路由提交/页面布局/转场结束。沿用EXPO_PUBLIC_OPENIM_ENTRY_TRACE=1，默认关闭；不开新调试页面或全局命令接口，不修改导航、原生hide时序、消息或账号操作。

IMStartup日志只允许schema/clock/phase/atMs，clock固定js-monotonic。账号/令牌/会话仅用于进程内匹配，不进入日志；关闭时不读钟、不写日志。钟不可用/倒退/非法或日志失败结束该观测，不影响产品动作。当前登录第一次符合条件的主列表及点击按同一观测关联，账号变化、第二次点击、已就绪列表失效使其不可继续；预加载页面必须匹配实际聊天路径才记录route commit，不把资料/搜索/读者页当作聊天路由。

列表需loaded、非空、无失败/离线、非归档/搜索/多选才记录home-data-layout；loaded可能来自本机快照，事件不证明已读取10000条加密历史。产品遮罩React提交不证明物理可见，native-splash-hide-requested仅说明已调用hide，JS时间不是OS进程时钟。不会自动生成cold-list样本或timingPassed；设备驱动仍须补OS启动、实际启动画面消失、真实点击完成、同一钟域及成对基线。主列表已经预热的聊天可能不再触发布局/动画，缺阶段不能补假事件。

新增16项纯观测器、4项ChatListScreen接线、6项诊断Hook回归源码，共26项，全部未运行/编译。只做源码审阅与轻量空白检查，8081保留，测试/类型检查/lint/依赖/生成/构建/联调继续排队。真实四端驱动与性能、安全验收仍未完成；无提交推送部署。

| IMStartup phase | 实际触发点 | 不能据此推断 |
| --- | --- | --- |
| home-data-layout | 符合条件的主列表content-size/布局回调 | 全部10000条历史已解密、屏幕已可见 |
| startup-cover-hidden-commit | SessionGuard的ready主页提交后Hook | 系统Splash已经移除 |
| native-splash-hide-requested | 原有SplashScreen.hide调用返回 | 合成器已显示应用内容 |
| chat-press | 主列表真实行onPress | 导航成功或聊天内容可见 |
| chat-route-commit | pathname与目标聊天匹配后的React提交 | 原生转场结束、触摸响应完成 |
| chat-layout | 目标聊天View的onLayout | 一定为前台页面；需结合路由与设备可见性 |
| chat-transition-end | 既有opening transition end回调 | Web无动画时可补同类事件 |
| home-data-invalidated / press-before-ready / press-superseded | 本次观测已不符合单次启动点击前提 | 可丢掉该轮后补齐100轮 |

后续驱动必须保留缺失/失败事件及整个轮次，不把JS atMs直接写到要求device-monotonic的observer.started/interactive/stopped。当前没有平台时钟换算、实际UI点击驱动或明文基线；本接线是这些驱动的应用观测输入，不是其替代实现。基线需使用独立且可比产物，同等诊断配置，不能为采样添加生产明文回退。

## 2026-11-27：Android 原生启动时钟接线（源码，未验证）

新增独立本地 Expo 模块 xim-startup-clock，只读当前进程 PID、进程启动 elapsedRealtime、采样 elapsedRealtime 与 debuggable 标志；不改生成的加密桥接、不注册服务/广播、不申请权限。可选模块仅在开启既有诊断且产生启动节点时读取；iOS/Web/未重建旧包缺模块时记录 unavailable，不用墙上时间补值、不影响导航。

IMStartup 原四字段保持，另输出 IMStartupClock，将 jsAtMs 与原生 sampledAtMs 分开。采样发生于 JS 节点之后，不能直接当节点发生时刻或画面可操作完成时刻；进程启动也不等于启动 Intent 的起点。仅固定字段可进入日志，桥接异常不输出错误内容。新增15项观测适配回归源码，全部未运行/编译。

仅源码编辑与轻量空白检查；原生自动链接、Gradle 编译及诊断关闭/旧二进制兼容待验证。四端驱动、同设备同启动时钟核验、真实可见性/点击、10000条历史前置条件和可比明文基线仍未完成。8081 保留，测试/类型检查/lint/依赖/生成/构建/联调继续排队；无提交推送部署，整体目标仍未完成。

原生接口语义依据 Android 官方 [Process.getStartElapsedRealtime](https://developer.android.com/reference/android/os/Process#getStartElapsedRealtime()) 与 [SystemClock.elapsedRealtime](https://developer.android.com/reference/android/os/SystemClock#elapsedRealtime())：前者为应用代码执行前的进程启动时间，两者使用包含休眠的设备单调时钟。模块在 API 24 以下返回不可用。不得与 uptimeMillis、JS performance.now 或宿主 Date.now 相减。

设备驱动后续必须核对启动前无该进程、启动后 PID/进程起点一致、同一设备启动周期、样本时间非递减以及构建确实为目标 release。PID 本身会复用，不证明同一轮。debuggable=false 也不能单独证明产物来源。日志缺失/采样不可用必须保留为未完成轮次，不能改用 JS 时钟制造通过结果。新增同步取钟与日志会有开销，基线和 E2EE 产物应使用相同诊断配置。

## 2026-11-27：Android 启动诊断采集命令（源码，未执行）

新增 capture-e2ee-android-startup.cjs 与独立解析/采集模块，通过有限的 adb logcat -d 读取当前应用进程的启动节点；读取前后核对设备 boot ID 和主进程 PID。命令只读，不安装/启动/停止应用、不点击、不清日志、不连接运行中的 Metro。输出目录必须尚不存在，原始设备标识只存摘要；仅保存固定 IMStartup/IMStartupClock 字段，其他日志不落盘。

拒绝坏 JSON、重复/缺失配对、跨进程/进程起点变化、时间倒退和额外字段；不可用原生时钟及失败点击节点明确保留，设备变化/日志溢出/读失败记录 incomplete。captured 仅表示诊断读取成功，始终 performanceSample:false；不调用性能通过判定。PID/boot ID 核对不是冷启动证明，原始日志环形缓冲缺记录时不补值。新增19项采集/解析回归源码，全部未运行。

8081 保留，脚本和 ADB 均未执行；测试/类型检查/lint/依赖/生成/构建/联调继续排队，无提交推送部署。实际 UI 驱动、同构基线和四端采样仍缺，整体目标未完成。

验证窗口释放、目标 Android 产物已生成并开启 EXPO_PUBLIC_OPENIM_ENTRY_TRACE=1 后，先完成一次实际进入页面，再用该命令采集。以下是使用说明，本轮没有执行：

```sh
node example/scripts/capture-e2ee-android-startup.cjs --adb /absolute/path/to/adb --serial DEVICE_SERIAL --package YOUR_QA_PACKAGE --output /absolute/path/to/new-capture-directory
```

输出 manifest.json、trace.json、status.json；失败可能只留 manifest/status。trace 不是 performance series 的 measurement.json，不能交给报告器作为100轮结果。旧包/不支持平台出现 unavailable；logcat版本、ReactNativeJS标签/格式、Expo模块链接和PID权限必须真机核对。默认不保留原始完整日志以免带出账号或消息；需要排查日志格式时另行在隔离QA账号环境检查。每轮使用新输出目录，保留失败，不以反复采集到成功代替真实轮次记录。

## 2026-11-27：冷启动页面定位与 Android 单次交互（源码，未执行）

沿用 EXPO_PUBLIC_OPENIM_ENTRY_TRACE=1，在健康主列表及首行附加固定 testID：xim-startup-list / xim-startup-first-chat；搜索、归档、多选、失败/离线列表不提供这两个定位点。选中聊天路由的现有根 View 使用 xim-startup-chat；预加载和次级路由不提供该标识。默认诊断关闭时不附加定位点，不把测试标识写入 accessibilityLabel，也不向标识编码用户/会话信息。

新增 e2ee-android-startup-hierarchy.cjs 和 e2ee-android-startup-ui.cjs：只识别有界 UiAutomator hierarchy/node 输出的必要属性；不返回或保存文字/朗读内容。交互适配器从目标包的列表与首行边界取点击中心，最多轮询30次，每轮200ms间隔，只发一次 input tap，随后必须观察到聊天定位点。已有聊天页、重复/跨包/坏结构、取消、命令失败或点击后无聊天页均拒绝；不猜坐标、不重试结果不明的点击。

新增16项解析/设备传输 mock 用例及1项真实行组件定位与朗读文案用例，并扩展既有列表/路由回归断言，全部未运行。脚本没有启动应用、管理串行锁或创建性能样本；上层驱动仍需补自有进程的冷启动/退出、设备时钟关联、10000条数据核验、可比基线与100轮编排。UIAutomator 的实际导出、原生窗口/Splash/遮挡、预热路由和真实点击效果尚未验证；chat-opened 明确 performanceSample:false，不是视觉验收或 P95 通过。

本轮只读源码、编辑文件及轻量空白检查，8081 保留，无 ADB/测试/类型检查/lint/依赖/生成/构建/联调，无提交推送部署；整体未完成。

定位依据 React Native 的 [ReactAccessibilityDelegate 源码](https://github.com/facebook/react-native/blob/main/packages/react-native/ReactAndroid/src/main/java/com/facebook/react/uimanager/ReactAccessibilityDelegate.kt)：普通 View 的 testID 映射到 accessibility resource-id。实际项目版本、Activity 隐藏、View 优化及设备导出仍须串行实测；源码接口并不证明目标设备已经导出同样结构。

openFirstAndroidChat 接受 {adb, serial, packageName, signal, attempts}，由未来的串行冷启动驱动调用。其轮询次数是查找上限，不是 ADB 进程超时保证；取消后必须等待在途命令结束，不因观测超时启动第二个驱动。返回结果不带耗时，不能把宿主接收时刻或 XML 存在直接填入 cold-list 的设备计时字段。该操作会点击一次首行，因此只应在隔离 QA 数据、验证窗口释放并取得设备独占后运行。

### 实际路由修正

按 example/app/chats/conversation/[id].tsx 的实际导出复查：该路由是 ConversationSettingsScreen，不是桌面聊天页。已删除先前启动诊断对它的接受，只允许 /chats/[id] 的真实聊天路由。新增设置页排除参数用例，编码 ID 的正例改到实际聊天路由；全部未执行。旧“桌面 conversation 路由可作为聊天打开证据”的记录不成立，以此更正为准。会话列表的选中高亮仍可覆盖设置等次级页，那与启动验收的成功终点不同，不修改产品高亮规则。


## Android 单次自有进程采集入口（2026-11-27，源码未运行）

run-e2ee-android-startup.cjs 将已有进程控制、真实首行交互和脱敏日志采集接在一起。它不是100轮性能采样器，不输出 measurement.json，也不填 elapsedMs/baselineMs。以下命令仅为窗口释放后的操作说明，当前没有执行：

```sh
node scripts/run-e2ee-android-startup.cjs \
  --adb /absolute/path/to/adb \
  --serial QA_DEVICE_SERIAL \
  --package QA_PACKAGE \
  --component QA_PACKAGE/.MainActivity \
  --apk-sha256 VERIFIED_SINGLE_APK_SHA256 \
  --source-sha256 VERIFIED_SOURCE_MANIFEST_SHA256 \
  --output /absolute/path/to/new-observation \
  --isolated-qa
```

前置条件：用户释放验证窗口；协调确认其他前端构建及高内存验证已经结束；使用独占设备和隔离 QA 账号/应用；预先安装已核对的单 APK release 诊断构建并完成所需数据准备；应用主进程已退出。驱动的机器锁仅与现有 Android QA 脚本互斥，不是全机器构建排队器，不能替代跨会话协调。--isolated-qa 是操作者的明确声明，不会自动检查或改写账号/数据。

流程与证据：

- 机器锁沿用 os.tmpdir()/xim-e2ee-android-qa.lock，设备锁沿用 /data/local/tmp/xim-e2ee-qa.lock，各次使用独立子目录标识。先核对已安装 base.apk 摘要，采集后再核对一次；分包安装拒绝。源码摘要只记录操作者声明，仍需另附构建溯源证据。
- 使用带远端回执的 pidof 区分明确未运行与 ADB 失败；boot ID、PID 和 /proc/PID/stat 的 starttime 共同识别进程。仅停止本次确认启动的进程。检查与 am force-stop 不是 Android 原子操作，必须保持设备独占，不得有人同时启动/替换应用。
- manifest.json 和 launch.json 记录产物、脱敏设备及进程信息；capture-01..30 各保存有限的诊断快照，原始日志、UI 文案、账号/会话标识不落盘。缺少转场节点时只继续采集，不再次点击。ADB 命令本身无强制超时，取消等待在途命令结束再处理自有进程，不能因等待较久并发启动下一轮。
- 顶层 status.json 为 observed / incomplete / inspection-required，performanceSample:false；子目录 captured 不代表整次成功。取消、ADB 断连、启动/退出归属不明、锁释放回执不明时不得自动删除锁或补跑。保留现有输出，在确认设备及进程状况后人工处理；不提供批量清锁操作。
- 同一次观察要求七个诊断节点齐全、前置列表/启动层请求节点不晚于点击、聊天节点不早于点击；原生时钟来自同 PID 且 release 标志明确，开始时间及采集时间必须落在本次设备观察区间。仍不能证明原生 Splash/遮挡实际消失、渲染已显示或10000条历史已经可用。

/proc/uptime 按10ms区间记录，而非精确时间戳。[Linux uptime 实现](https://github.com/torvalds/linux/blob/master/fs/proc/uptime.c)输出两位小数并应用时间命名空间偏移；[Android elapsedRealtime 实现](https://android.googlesource.com/platform/system/core/+/refs/heads/android13-gsi/libutils/SystemClock.cpp)使用 CLOCK_BOOTTIME。实际目标设备的应用与 shell 时钟对应、读取权限和 OEM 行为仍需实测，不据源码推断验收通过。

待执行：e2ee-android-startup-process.test.cjs 的18项与 e2ee-android-startup-runner.test.cjs 的19项回归；随后串行完成既有解析/UI/采集回归和真机单次观察。所有37项当前未运行。100轮基线交替编排、真实列表可见可操作终点、数据规模核验及跨平台采样仍未完成，不能把本段入口当作完整性能驱动。

## 长离线扫描的100页阻断修正（2026-11-27，源码未验证）

Web/macOS message/pull扫描现与Native一样读完固定快照，不在第100页强制结束。未来epoch会把持久游标固定在较早序号；原上限使下一次重试仍扫描相同前缀，不能凭“可重试”宣称后续页可达。现在只有明确到快照尾部才完成排空，随后才允许既有MLS更新继续。仍逐页请求/持久化、校验前进与快照不变，不并行拉页，不将扫描中到达的新消息并入当前快照。

对应7项长分页回归及5项坏头持久拒绝回归均未执行；新控制器恢复测试依赖模拟持久状态，不等于真实Worker重启或OPFS掉电。真实1000提交追赶、服务端字节短页、成员变更/迟到旧epoch消息、UI响应与30秒P95仍待验证。源代码允许读完长快照不表示总耗时有上界；取消仍依赖已有账号归属检查及在途网络请求结束。

## 原生恢复的跨批次元数据预算修正（2026-11-27，源码未验证）

原生恢复去掉“同一版本累计100页”的报错/重置条件，后台仍每批最多4页并共享密文处理额度。超过100页的已验证前缀不会令后面的分片永久不可达；手动恢复沿用显式Infinity扫描，直到清单结束或出错。对象游标仍需严格递增且每页不超过100项，完成/错误后仍重扫以发现前插清单。

四项新源用例使用10101条合成元数据，不是10000条真实消息性能采样；未执行。旧文中的“原生元数据每版本100页上限”已被本次修正替代。chat迁移摘要的8192条清单限制保持，真实网络、导入速度、收发响应、退役/清理及P95仍待验证。

## 2026-11-27：串行采样清理失败时保留阻断（源码，未执行）

`e2ee-performance-runner.cjs` 原先在 finally 无条件解除进程内串行锁，prepare/close 报错后仍允许下一组采样。现从调用 prepare 前标记资源清理未确认，只有返回夹具的 close 成功结束才确认；缺少 close、prepare 抛错或 close 抛错会令当前采集器进程持续拒绝新系列，且拒绝发生在创建后续输出目录或调用驱动之前。status.json 的 incomplete 状态增加 cleanup: confirmed/unconfirmed；即使状态写盘失败也保留阻断。

prepare 的内部回收仍由驱动负责，但采集器不能由异常推断已回收。发生未确认情况后须先检查原任务资源再启动新采集器进程；没有自动重置入口。这个进程内标记不替代跨进程/跨会话机器协调，也不能凭新进程或超时推断设备进程已停止。测量失败而 close 成功时仍允许另起完整系列，原失败目录保留，不向同一目录补样本。

新增三项未运行回归（缺少 close、测量失败且清理成功后接续、状态写失败仍阻断），并增强 prepare/close 两个既有失败场景，核对不启动后续驱动/不创建后续目录。测试通过独立模块实例模拟不同采集器进程，仅用于用例隔离，产品不得重载模块绕过阻断。

本轮没有实际运行采样、ADB、测试、类型检查、lint、依赖处理、生成、构建或联调；仅源码审阅和空白检查。8081 保留，无提交推送部署，后端与 OpenIM 未修改。真实四端驱动/基线、100轮结果与跨端安全验收仍未完成。

