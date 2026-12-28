# Android 正式签名

背景：build17 之前的 Android 包都用 React Native 模板自带的 `debug.keystore` 签名。这个文件人人都能下载，任何人都能用它做出同签名的「升级包」，覆盖安装后接管 XIM 的数据和 Keystore 里的 E2EE 密钥（`FRONTEND_SECURITY_REVIEW_2026-12-24.md` 高-1）。现在 release 构建只用 XIM 自己的密钥。

## 1. 构建怎么拿到密钥

`example/plugins/withReleaseSigning.cjs` 在 prebuild 时改写 `android/app/build.gradle`：

- release 使用 `signingConfigs.release`，密钥从 Gradle 属性（`-P`）或环境变量读取：

  | 名字 | 含义 |
  |---|---|
  | `XIM_ANDROID_KEYSTORE` | keystore 文件路径（PKCS12，只放在发布机上） |
  | `XIM_ANDROID_KEYSTORE_PASSWORD` | keystore 密码 |
  | `XIM_ANDROID_KEY_ALIAS` | 密钥别名 |
  | `XIM_ANDROID_KEY_PASSWORD` | 密钥密码（PKCS12 与 keystore 密码相同） |

- 打 release 包（`packageRelease`、`bundleRelease`）时，这四项缺任何一项、文件不存在，或者指向 `debug.keystore`，构建直接失败。不会再退回 debug 签名。
- debug 构建不受影响。
- 密钥和密码绝不进仓库，也不写进 `gradle.properties`。

改了插件或者第一次用，要重新 prebuild：`npx expo prebuild --platform android`。

## 2. 生成密钥（发布负责人做一次）

```bash
mkdir -p ~/.xim-release/android && chmod 700 ~/.xim-release/android
```

```bash
keytool -genkeypair -v -storetype PKCS12 -keystore ~/.xim-release/android/xim-release.p12 -alias xim-release -keyalg RSA -keysize 4096 -validity 10000
```

- 密码由你自己输入，并存进密码管理器。
- keystore 文件和密码都要离线备份两份。**密钥丢了就再也发不了能覆盖安装的升级包**，所有用户只能卸载重装。
- 记下证书指纹，出包检查要用：

```bash
keytool -list -v -keystore ~/.xim-release/android/xim-release.p12 -alias xim-release
```

### 已生成（2026-12-28）

- keystore：`~/.xim-release/android/xim-release.p12`，别名 `xim-release`，RSA 4096，有效期到 2054-05-15，所有者 `CN=XIM, OU=XIM, O=XIM, C=CN`。
- 密码：随机生成，放在 `~/.xim-release/android/xim-release.pass`（只有本机用户可读）。打包时用 `XIM_ANDROID_KEYSTORE_PASSWORD="$(cat ~/.xim-release/android/xim-release.pass)"`，`XIM_ANDROID_KEY_PASSWORD` 用同一个值。
- 证书 SHA-256：`B1:7F:53:81:D1:9B:C6:34:1E:29:8E:DB:3C:E6:9F:0F:F7:10:57:7C:80:9B:44:88:4D:43:E6:3D:EE:EE:96:35`。
- 已用它给一份 APK 副本签名，apksigner 读回的证书和上面一致。
- 备份（2026-12-28）：
  - 第二份在另一块物理盘 E 上：`/Volumes/E/forge/secrets/xim-release-android/`（`.p12` 和 `.pass`，目录 700、文件 600）。SHA-256 与原件一致，用原密码能打开，证书指纹相同。
  - 密码另存进这台 Mac 的登录钥匙串，条目是 “XIM Android release keystore”，账户 xim-release。
  - **还缺异地备份**：两块盘在同一台 Mac 上，Mac 丢失或损坏时会一起丢。还需要人把 `.p12` 拷到 U 盘或存进密码管理器，放在别处。
- 正式配置出包检查（2026-12-28）：不带本地 QA 网络插件，服务器设为测试环境的 https 地址，用这把密钥签名（脚本在 `.artifacts/security-test-20261226/build-android-release-check.sh`）。
  - 第一次没通过：JS bundle 里有 `http://127.0.0.1:10002`。原因是 `config.ts` 整个 import 了 `server-defaults.json`（7f541a0 引入），本地默认地址跟着进了所有正式包。已改回在 `config.ts` 里写字面量：设了环境变量后，打包时这些字面量会被折叠掉。这个 JSON 现在放在 `desktop/server-defaults.json`（只有桌面暂存读它），`desktop/stage.test.cjs` 检查这些字面量和 JSON 一致，并禁止 `config.ts` import 这个 JSON。
  - 修复后 `check-android-signing.mjs --expect <指纹>` 通过：签名者与预期一致；没有明文流量、没有允许备份、没有本地地址、没有 TURN 中继。

## 3. 出包后检查

每个交付的 APK 或 AAB 都要过一遍：

```bash
node example/scripts/check-android-signing.mjs <app.apk> --expect <证书 SHA-256>
# 或在 example/ 里：yarn check:android-release <app.apk> --expect <证书 SHA-256>
```

用 debug 证书签的包、或者签名者和 `--expect` 不一致的包，都会被拒绝，退出码 1。也可以用环境变量 `XIM_ANDROID_CERT_SHA256` 代替 `--expect`。

APK 还会多查几项，有任何一项就拒绝：
- 允许明文流量（`usesCleartextTraffic`），或带了网络安全配置（说明打进了本地 QA 网络插件 `OPENIM_LOCAL_QA=1`）；
- 允许备份（`allowBackup`）；
- JS bundle 里有本机或局域网地址（127.0.0.1、10.0.2.2、192.168.x.x 等，React Native 自带的 `localhost:8081` 除外），或者 http/ws 明文的服务器地址。
- JS bundle 里有 TURN 中继地址（`turn:` / `turns:` 后面跟主机名或 IP）：说明打包时设置了只给 QA 包用的 `EXPO_PUBLIC_CALL_RELAY_ICE_SERVERS`，中继账号会跟着包发给所有人。

这几项规则在 `example/scripts/android-release-content.mjs`。AAB 只查签名，不查这几项（AAB 里的清单是 protobuf 格式，aapt2 读不了），脚本会明确提示"NOT checked"；要交付 AAB，先用 bundletool 从它生成一个 universal APK 再检查。

所以连本地服务的 QA 包过不了这个检查，这是预期的：它只用来检查要交出去的正式包。

## 4. 分发渠道（需要决定）

- **只上 Google Play**：这把密钥作为「上传密钥」，开启 Play App Signing，由 Google 保管真正的签名密钥。
- **同时直接下载 APK（国内商店、官网、测试环境）**：所有渠道必须用同一把签名密钥，否则不同渠道的包不能互相覆盖安装。这种情况下就用这把密钥直接签名；如果也上 Play，就把它作为 app signing key 上传给 Play。

## 5. 已装测试版的手机

签名一换，系统不允许覆盖安装旧包：

1. 先让测试人员在旧版里确认恢复码还能找到。
2. 卸载旧版（会清掉本机 E2EE 密钥和本地历史）。
3. 安装新签名的包，用恢复码恢复。

versionCode 照常继续往上加。
