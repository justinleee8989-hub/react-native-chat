# XIM E2EE 构建与源码状态

自 2026-12-02 起，本模块只提供群密钥方案（[设计](../../../docs/openim/XIM_E2EE_GROUP_KEY_DESIGN_2026-12-02.md)）所需的无状态密钥函数：账号密钥（SSK、版本化 AEK）、设备证书、群密钥封装（xim seal v2）、消息加密与签名、通话密钥、配对 v2，以及附件和媒体分段加密。MLS 引擎、本机 SQLite 历史库和历史备份已删除；历史消息从 OpenIM 拉取后用群密钥解密。

## 源码

- `src/group_key.rs`：群密钥封装、消息加解密与签名、通话密钥（`group_key_tests.rs` 固定了测试向量）。
- `src/account_secrets.rs`：账号私密材料，用恢复码封存。
- `src/certificate.rs`：设备证书与设备撤销签名。
- `src/pairing.rs`：配对 v2（请求、批准、完成）。
- `src/keys_api.rs`：两端共用的接口；`src/bindings_keys.rs`（uniffi，函数名 `keys_*`）和 `src/web_keys.rs`（wasm，函数名 `keys*`）分别导出。
- `src/media*.rs`、`src/bindings_media.rs`、`src/web_media.rs`：附件与媒体加密。

## 构建入口（串行执行）

进入本目录，使用 Rust >=1.91 与项目锁定依赖；默认 release，可用 `XIM_E2EE_PROFILE=debug` 选择 debug。脚本默认 `CARGO_BUILD_JOBS=1`。

- `scripts/build-native.sh bindings`：先生成 native-bindings 库，再用 example 依赖中的 UniFFI 生成器输出 JSI/TypeScript；FFI 变化后必须重建。
- `scripts/build-native.sh android`：要求 `ANDROID_NDK_HOME` 和 aarch64-linux-android 目标。
- `scripts/build-native.sh ios`：依次构建设备和 Apple Silicon 模拟器库，再生成 XCFramework。
- `scripts/build-native.sh web`：要求 wasm32-unknown-unknown 与 Cargo.lock 匹配的 wasm-bindgen CLI；产物输出到 `target/xim-e2ee-web/<profile>`。

## Web 资产

Web 资产目录为 `/xim-e2ee/v9/`，包含密钥 Worker（`keys-worker.js` 与 wasm）、受保护媒体播放器与 Service Worker，以及通话用的 LiveKit E2EE Worker。将本轮生成的 wasm-bindgen 输出目录设为 `XIM_E2EE_WASM_ASSETS`，删除旧的 `public/xim-e2ee/v9` 后执行 `yarn prepare:e2ee-web`。`web/assets.lock.json` 固定协议版本、wasm-bindgen 版本和 LiveKit Worker 的 SHA-256；校验不通过时不生成任何产物。
