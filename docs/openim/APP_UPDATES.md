# 更新发布规范（手机热更新、整包升级、桌面和网页）

XIM 是端到端加密的 IM，热更新会替换处理明文和密钥的 JavaScript，所以热更新通道必须强制签名。本文是发布前必须遵守的规则和操作步骤。

## 1. 能用热更新发什么

热更新只能用来：

- 修 bug（崩溃、显示错误、逻辑错误、文案错误）；
- 调整 JS 层的界面细节和交互，不改变功能的范围和用途；
- 安全修复。

不能用来：

- 改变 App 的主要功能或用途，增加商店审核时没有的新功能、新业务或新入口；
- 改加密协议、密钥派生或密钥存储的方式（这类改动要整包发版，经过完整评审和测试）；
- 绕开商店审核做原生能力、权限、支付或内容方面的改动；
- 下发任何未经签名的代码。

依据：App Store 审核指南 2.5.2 和 Apple Developer Program License Agreement 3.3.1(B) 只允许在不改变 App 主要用途、不新增商店未审核功能的前提下下载解释执行的代码。Google Play 对通过 Play 以外渠道更新代码也有类似限制（只允许 JS 等解释执行代码，不能下载原生可执行代码）。拿不准的改动一律整包发版。

改了原生代码、原生依赖、`app.json` / `app.config.js`、Expo SDK 版本或任何会改变 fingerprint 的内容，都要整包发版。fingerprint 变了以后，旧的更新不会下发到新包，新的更新也不会下发到旧包。

## 2. 签名和密钥

- 签名算法 RSA PKCS#1 v1.5 + SHA-256，keyid `main`。
- App 内置证书：`example/certs/certificate.pem`（只有公钥，提交在仓库里）。签名验证不通过的清单或指令，App 一律拒绝。
- 私钥只放在发布机或 CI 的密钥管理里，默认路径 `~/.xim-release/code-signing/private-key.pem`（权限 600），也可以用 `XIM_UPDATES_PRIVATE_KEY` 指定。
  - 绝不能放到服务器上，也不能提交进任何仓库。发布脚本发现私钥在 git 仓库里会拒绝运行，仓库的 `.gitignore` 也忽略了 `private-key.pem`。
  - 服务器只配置证书（`app-update.yml` 的 `codeSigning.certificate`），用来拒绝登记签名不对的条目，它本身没有能力签名。
- 生成密钥（只在发布机做一次）：

  ```bash
  npx expo-updates codesigning:generate --key-output-directory ~/.xim-release/code-signing --certificate-output-directory certs --certificate-validity-duration-years 10 --certificate-common-name "XIM App Updates"
  ```

  换密钥等于换证书，必须整包发版；旧包只认旧证书。证书到期前要整包发版换新证书。
- 现在仓库里的证书是本地开发和 QA 用的，正式发版前要在发布机重新生成一套，替换 `certs/certificate.pem`。
- 测试环境（`im.deepseekr2.ac`，渠道 `test`）用的就是仓库里这张证书（sha256 `E86D5CC75BD99459…`，副本在 `~/.xim-release/test-env/certificate.pem`）。签名私钥是 `~/.xim-release/code-signing-qa-20261203/private-key.pem`，发布时必须设置 `XIM_UPDATES_PRIVATE_KEY` 指向它。
  - 默认路径 `~/.xim-release/code-signing/private-key.pem` 配的是另一张证书，签出来的热更测试服务器会拒绝。
  - 2026-12-13 已核对：服务器上已发布的 test 清单都能用这张证书验签通过。

## 3. 渠道和版本

- 渠道由构建时的 `XIM_UPDATES_CHANNEL` 决定（默认 `production`），写进原生配置，请求头为 `expo-channel-name`。
- runtimeVersion 用 fingerprint 策略，构建时算好写进包里；发布脚本用 `expo-updates runtimeversion:resolve` 算同一个值。发布前必须在与构建相同的提交、相同的依赖下运行脚本。
- fingerprint 的计算范围在 `example/fingerprint.config.js`：在 Expo 默认（balanced）基础上做了两处调整。
  - 不计 `package.json` 的 scripts：它们是开发和发布工具，加一个脚本就会让所有已装的包收不到之后的热更新。
  - 不计 `.gitignore` 的内容，原因相同（ios/、android/ 是否算生成目录仍按它判断）。
  - 版本号（`version`、iOS buildNumber、Android versionCode）计入：整包升级提示读的是更新清单里的版本号，改了版本号之后发的热更新不能下发到旧版本的包。
- 导出会把 `EXPO_PUBLIC_*` 环境变量写进 JS，必须和被更新的包用一样的值（脚本开头会打印出来，发布前核对）。
- 脚本把公开的 app 配置（`expo config --type public`）写进清单的 `extra.expoClient`，和 EAS 一样。没有它，运行更新时 `Constants.expoConfig` 为空，读不到版本号等配置。

## 4. 发布流程

在 `react-native-chat/example` 目录：

1. 登录管理后台账号（只在终端输入密码，令牌保存在 `~/.xim-release/admin-token`，权限 600）：

   ```bash
   yarn app-update login
   ```

2. 导出、签名、上传、登记，登记后是草稿：

   ```bash
   yarn app-update publish --platform all --message "修复：会话列表偶发空白"
   ```

   `--urgent` 表示紧急更新：下载后 App 会显示横幅「有新版本可用 · 已下载完成，点「更新」即可使用」，用户点「更新」马上生效。`--rollout 10` 表示登记时就设为 10% 灰度。

3. 先在内部 QA 包上验证（QA 包用 `XIM_UPDATES_CHANNEL=qa` 构建，发布时加 `--channel qa`）。
4. 发布：

   ```bash
   yarn app-update status <id> published
   ```

5. 灰度：先 5%～10%，观察 `yarn app-update list` 里的启动成功和失败数，再逐步加到 100%：

   ```bash
   yarn app-update rollout <id> 50
   ```

   灰度按设备 ID（expo-updates 的 `EAS-Client-ID`）和更新 ID 的哈希稳定分桶：同一台设备对同一个更新总在同一个桶里，提高比例只会加入新设备，不会把已经拿到的设备移出去。没有命中的设备拿到下一个较旧的已发布更新。

## 5. 生效时机

- 冷启动时 App 在后台检查更新，不等待下载（`fallbackToCacheTimeout: 0`），这次启动仍运行旧代码。
- 回到前台时也会检查一次（两次之间至少隔 10 分钟）。
- 下载好的更新在下一次冷启动生效；紧急更新可以由用户点横幅上的「更新」马上生效。
- 用户点了横幅上的「稍后」，「我的」标签和「关于 XIM」那一行会出现小红点，直到用户打开关于页。
- 「我的 → 关于 XIM」有一行「检查更新」：
  - 已有下载好的更新（紧急或普通，包括点过「稍后」的）时，显示「新版本已就绪」和「更新」按钮，点了马上生效。
  - 否则点这一行立即检查，有新更新就后台下载，下完变成「新版本已就绪」；没有就显示「已是最新版本」，查不到显示「检查失败，请稍后重试」。
  - 开发版不显示这一行。

## 6. 暂停和回滚

- 暂停：`yarn app-update status <id> paused`。新设备不再拿到它；已经装上的设备继续运行，直到有更新的条目下发。
- 回滚到包内代码：

  ```bash
  yarn app-update rollback --platform all --message "回滚 <id>"
  yarn app-update status <rollback-id> published
  ```

  这是签名的 `rollBackToEmbedded` 指令，设备在下一次检查时收到，再下一次冷启动回到包内代码。
- 回滚到旧的更新：

  ```bash
  yarn app-update republish <old-id>
  yarn app-update status <new-id> published
  ```

  设备不会接受比当前运行的更新更旧的清单，所以不能直接重新发布旧条目，脚本会用同样的 JS 和资源、新的 ID 和时间重新签名登记。
- 出问题时的顺序：先暂停问题更新，再发布回滚指令或重发旧更新，确认失败数不再增长。

## 7. 启动统计

App 在一个更新上稳定运行 10 秒后上报「启动成功」。以下两种情况上报「启动失败」：

- 某个更新还没稳定运行，下一次冷启动时已经换成了别的代码。这是界面出现前就崩溃，expo-updates 把它回退了。
- 同一个更新连续 2 次启动都没撑过 10 秒，第 3 次启动时上报。这是界面出现后才崩溃，expo-updates 不会回退，每次冷启动都还会运行它，直到服务端暂停它并发布回滚指令。

每台设备对每个更新的每种结果只计一次。上报不带账号信息，只有更新 ID 和本机安装 ID。

看到失败数增长，就按上一节的顺序处理：先暂停，再发布回滚指令。设备下载到回滚指令后，下一次冷启动回到内置代码。

## 8. 服务端

和 chat 其他功能一样分层：
- 条目（登记、查询、发布状态、灰度、选哪条给设备、启动上报）是 admin RPC（`admin.proto` 的 `*AppUpdate*` 方法，`internal/rpc/admin/app_update.go`），数据在 `pkg/common/db`（`table/admin/app_update.go`、`model/admin/app_update.go`）。
- chat-api（`internal/api/chat/app_update.go`）：`GET /app_update/manifest`（Expo Updates 协议 v1）、`GET /app_update/assets/<sha256>`、`POST /app_update/launch`、`GET|HEAD /app_update/desktop/<渠道>/<文件>`。不需要登录。
- admin-api（`internal/api/admin/app_update.go`）：`/app_update/asset/upload`、`register`、`get`、`list`、`status`、`rollout`、`desktop/upload`，需要管理员令牌。上传的文件直接写进存储，不经 RPC。
- 协议本身（清单校验、签名校验、按设备选条目、multipart 响应、存储）在 `pkg/appupdate`。
- 数据：Mongo 集合 `app_update`、`app_update_launch`；资源放在 MinIO 单独的 bucket `app-updates`，文件名是内容的 SHA-256。
- 配置：`config/app-update.yml`（`enable`、`storage.*`、`codeSigning.certificate`、`codeSigning.keyID`），admin-rpc、chat-api、admin-api 都读它；也可以用环境变量 `CHATENV_APP_UPDATE_*` 覆盖（如 `CHATENV_APP_UPDATE_ENABLE=true`）。没有开启时，manifest 一律返回 204（没有更新），发布接口拒绝。
- 服务器被攻破时，攻击者最多能扣住更新或重放旧的已签名条目（设备不接受比当前更旧的清单），无法下发自己的代码。

## 9. 整包升级提示

热更新改不了原生代码，也改不了 app 版本号（版本号在 fingerprint 里）。需要用户装新包时，用管理后台的版本表（`/application/add_version`，chat-api 公开读 `/application/latest_version` 和 `/application/page_versions`）：

- `platform`：`ios` 或 `android`（和 `Platform.OS` 一致）。
- `version`：新包的版本号，和 app.json 的 `version` 比较，按数字逐段比（`1.10.0` > `1.9.2`）。
- `url`：iOS 填 App Store 链接（`https://apps.apple.com/...` 或 `itms-apps://`），Android 填 APK 下载地址（必须 `https://`）或 `market://`。其他地址 App 不会打开。
- `text`：更新说明，原样显示在弹窗里。
- `force`：强制。这一条比本机新且是强制时，弹窗不能关闭，只能去更新。
- `latest`：设为 true 的那一条是最新版本（latest_version 返回它）。
- `hot`：旧的热更新标记。带 `hot` 的条目 App 忽略，热更新走上面的 OTA。

App 在启动时和回到前台时（最多每 6 小时一次）检查：

- 最新版本比本机新、不强制：弹窗「发现新版本 x.y.z」，可以选「以后再说」。选了之后同一个版本不再提示，更新的版本会再提示。
- 最新版本强制，或者本机和最新版本之间有任何一个强制版本（例如本机 1.0.0，1.0.5 强制，最新 1.1.0 不强制）：弹窗不能关闭。
- 点「更新」打开 `url`；打不开时弹窗里显示「无法打开下载页面，请稍后重试」。
- App 锁关着时不显示可选提示；强制提示照常显示（它不含私人内容）。

强制升级会挡住所有用户的使用，只用在旧版本无法再正常工作（例如协议不兼容、安全问题）时。

## 10. 桌面端（macOS、Windows）自动更新

桌面版是 Electron 外壳（`example/desktop`，在 feat/xim-e2ee 分支）加 Web 构建。自动更新在 `example/desktop-updates`：electron-updater 的 generic 源，源由 chat-api 提供：`<chat>/app_update/desktop/<渠道>/latest-mac.yml`，文件放在 MinIO 的 app-updates 桶 `desktop/<渠道>/` 下。

- **安全：** latest-mac.yml 本身不签名。macOS（Squirrel.Mac）只安装与正在运行的 App 同一个 Developer ID 签名、同一个 Bundle ID 的新包，electron-updater 还会核对 yml 里的 sha512。服务器或存储被攻破，也装不进别人签的包。所以桌面包必须用 Developer ID 签名并公证；签名私钥只在发布机上。
- **没有 Developer ID 签名的 App 不能自更新：** 它会报告 unsupported，页面退回第 9 节的整包升级提示（版本表里 `platform` 填 `mac`，`url` 填 DMG 下载地址，必须 https）。
- **生效时机：** 启动 15 秒后检查一次，之后每 4 小时一次；后台下载，下载完页面顶部显示「有新版本可用 · 已下载完成，点「更新」即可使用」。点「更新」立即安装并重开；不点的话，下次退出 App 时安装。「关于 XIM」里同样有「检查更新」：可以手动检查；已下载的版本显示「新版本已就绪 · 更新」，点了重启安装。没有 Developer ID 签名、不能自动更新的包不显示这一行。

发布（在 `example/desktop-updates`，先 `yarn install`）：

1. 照常导出 Web，用 `desktop/stage.cjs` 生成资源目录（未签名）。
   打包前必须设好 `EXPO_PUBLIC_OPENIM_CHAT_URL`、`EXPO_PUBLIC_OPENIM_API_URL`、`EXPO_PUBLIC_OPENIM_WS_URL` 三个服务器变量，没设时 `stage.cjs` 报 `XIM_SERVERS_UNSET` 拒绝暂存（只有本地开发用 `--dev` / `XIM_DESKTOP_DEV=1` 才取 127.0.0.1 默认值）；Windows 包同样先走这一步。暂存时这三个值必须和导出 Web 时相同：它们决定页面 CSP 放行哪些服务器（`package.json` 的 `ximConnect`），不一致时暂存失败。对象存储或 LiveKit 在别的主机上时，另设 `XIM_DESKTOP_CONNECT_ORIGINS`（见 `example/desktop/README.md`）。
2. 加入自更新：

   ```bash
   node release.mjs stage <资源目录> --feed https://<chat 域名>/app_update/desktop/production/
   ```

   这一步替换入口 main.cjs（壳本身不改），把 updater 放进 `updates/`，把 `preload-updates.cjs` 追加到 `e2ee/preload.cjs` 末尾，复制 electron-updater，并在 package.json 写入 `ximUpdates.url`。
3. 打包、签名、公证（版本号必须比线上的高，electron-updater 不降级）：

   ```bash
   node package.mjs --template <官方 Electron 45.8.2 的 Electron.app> --resources <资源目录> \
     --out <新目录> --notary-profile <公证配置名>
   ```

   脚本把可执行文件和 4 个 Helper 改名为 XIM（Electron 靠这个名字判断是不是正式包），写入 Bundle ID（默认 `com.forgelab.xim.desktop`，不能改，Keychain 里的设备密钥和自动更新都依赖它）和版本号，用 Developer ID 由内向外签名（hardened runtime，权限见 `entitlements.plist`，含摄像头和麦克风，之前的包缺这两项，通话拿不到摄像头和麦克风），再公证、装订，并生成公证过的 dmg。

   模板必须是官方 `electron-v45.8.2-darwin-arm64.zip` 解压出的 `Electron.app`，不能再用上一版 XIM.app：后者已经打过 asar、翻过 fuses，脚本会拒绝。模板 Info.plist 的 `CFBundleVersion` 不等于 `package.mjs` 的 `electronVersion`（Windows 打包用同一个常量）时也拒绝。
   资源会打进 `Resources/app.asar`，头部哈希写进 Info.plist 的 `ElectronAsarIntegrity`；签名前翻转 Electron fuses：关闭 RunAsNode、NODE_OPTIONS 和 --inspect，只加载校验过的 app.asar。正式包启动时如果带了 `--remote-debugging-port` 等调试参数，会直接退出（`desktop/debug-switches.cjs`）。
   Electron 45 最低要求 macOS 13，macOS 12 的用户无法升级到这一版。
   `entitlements.plist` 只保留 `allow-jit`、摄像头和麦克风；`allow-unsigned-executable-memory` 已去掉（Electron 45 不需要，2026-12-26 打包启动验证过）。

   公证配置只需在发布机上建一次（会自己询问 App 专用密码，脚本看不到）：

   ```bash
   xcrun notarytool store-credentials <公证配置名> --apple-id <Apple ID> --team-id 57W2T4QX6D
   ```

4. 上传（只上传，用户还拿不到）：

   ```bash
   node release.mjs upload <XIM.app> --channel production
   ```

   脚本先检查 `codesign --verify --deep --strict` 和 Developer ID，再用 ditto 打 zip，上传 zip、`<zip>.blockmap` 和 `latest-mac.<版本>.yml`。

   **差分下载：** blockmap 把 zip 按内容切成平均约 32KB 的块。App 缓存里留着上一次下载的 `update.zip`，所以再更新时只下载变了的块：同一 Electron 版本之间通常只有网页代码那几 MB（实测 1.0.7→1.0.8 下载 8.4MB，整包 116MB）。从 dmg 安装后的第一次自更新没有缓存，仍是整包下载；找不到 blockmap 或校验不过时也自动退回整包下载。切块参数（`release.mjs` 的 `blockMin`、`blockMask`、`blockMax` 和哈希表）不能改，否则新旧版本切法不同，块对不上。上传仍是整个 zip，nginx 要给 `/app_update/desktop/upload` 放开 `client_max_body_size`（如 `1100m`）。
5. 发布：`node release.mjs publish <版本> --channel production`，即把它变成 `latest-mac.yml`。
6. 回滚：桌面端不能降级。发布一个修复后的更高版本；紧急时先发布上一个好版本的代码，用新版本号重新签名。

### Windows（x64）

- 外壳同一份代码；在这台 Mac 上打包，不需要 wine：`@electron/packager` 生成 XIM.exe（用 resedit 写图标和版本信息），`electron-builder --prepackaged` 用原生 makensis 做 NSIS 安装包（按用户安装，不要管理员；卸载保留 `%APPDATA%\XIM`，设备密钥在里面）。
- 源是 `<chat>/app_update/desktop/<渠道>/latest.yml`（electron-updater 在 Windows 读这个名字）。
- **安全：** 和 Mac 同一原则。只有带有效 Authenticode 签名、且签名者 CN 等于构建时写入的 `ximUpdates.publisherName` 的 App 才自更新，electron-updater 也只装同一发布者签名的安装包。未签名的包报告 unsupported，页面退回第 9 节的整包升级提示：版本表 `platform` 填 `windows`，`url` 填安装包的 https 下载地址（可以就是上传到渠道里的那个 exe）。页面按 UA 里的 `Windows NT` 选平台。
- 发布（在 `example/desktop-updates`，先 `yarn install`）：

  ```bash
  node release.mjs stage <资源目录> --feed https://<chat 域名>/app_update/desktop/production/ [--publisher "<签名证书 CN>"]
  ELECTRON_CACHE=/Volumes/E/forge/cache/electron ELECTRON_BUILDER_CACHE=/Volumes/E/forge/cache/electron-builder \
    node package-win.mjs --resources <资源目录> --out <新目录>
  node release.mjs upload <新目录>/XIM-Setup-<版本>-x64.exe --platform windows --channel production
  node release.mjs publish <版本> --platform windows --channel production
  ```

  `package-win.mjs` 产出 `XIM-Setup-<版本>-x64.exe`、`.blockmap` 和 `latest.yml`；`upload` 核对 latest.yml 的版本、文件名、sha512、大小后上传为 `latest.<版本>.yml`，`publish` 把它变成 `latest.yml`。Electron 版本固定 45.8.2（与 Mac 相同），App ID 固定 `com.forgelab.xim.desktop`（外壳的通知 ID 与之相同）。

  和 Mac 一样防篡改：资源打进 `resources\app.asar`，`@electron/packager` 把头部哈希写进 XIM.exe 的 `INTEGRITY/ELECTRONASAR` 资源；随后翻转 fuses（关闭 RunAsNode、NODE_OPTIONS 和 --inspect，打开 asar 完整性校验和只从 asar 加载），脚本会核对哈希和 fuse 字节；带调试参数启动的正式包直接退出（`desktop/debug-switches.cjs`）。以后签名必须在翻转 fuses 之后（签名会覆盖 XIM.exe 的内容校验）。

## 11. 网页版更新

- **导出：** `yarn web-release <新目录>` 导出 Web 构建，构建号（时间加提交号）写进 JS（`EXPO_PUBLIC_XIM_WEB_BUILD`），同时写 `version.json`。
- **托管规则：** `index.html` 和 `version.json` 必须 `Cache-Control: no-cache`；`/_expo/static/` 下文件名带哈希，可以长期缓存。`yarn web-serve <目录>` 是参考实现。nginx 写法：

  ```nginx
  location = /index.html   { add_header Cache-Control "no-cache"; }
  location = /version.json { add_header Cache-Control "no-cache"; }
  location /_expo/static/  { add_header Cache-Control "public, max-age=31536000, immutable"; }
  location / { try_files $uri $uri/ /index.html; add_header Cache-Control "no-cache"; }
  ```

- **部署顺序：** 先传其他文件，最后传 `version.json`，避免页面在新 JS 还没到时就提示刷新。
- **页面行为：** 页面打开时、回到前台时、以及每 10 分钟，请求一次 `/version.json`。构建号和自己的不同，顶部显示「刷新页面以使用新版本」，点「刷新」重新加载。「关于 XIM」的「检查更新」会立即请求一次；有新版本显示「新版本已就绪 · 刷新」。开发版没有构建号，不检查。桌面版里的页面不检查，由桌面自动更新负责。

## 12. 已知限制

- 如果更新在 bundle 加载时就崩溃（App 自己的代码还没运行），本机不会留下记录。expo-updates 会在设备上回退它，但服务端统计不到这次失败。
- 用户在 10 秒内关掉 App 也算一次「没撑过 10 秒」。连续两次这样关掉，会被误记为一次失败，正常使用中很少见。
- Windows 安装包目前不签名：首次运行有 SmartScreen 提示，也不能自更新（只能走版本表 `windows` 的下载提示）。正式签名需要证书（Azure Artifact Signing 或支持云签名的 OV 证书）。
- 网页版的「刷新」提示只说明有新版本，不区分是否必须刷新；旧页面仍可继续用，直到服务端接口不再兼容。
