#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-1}"
profile=${XIM_E2EE_PROFILE:-release}
case "$profile" in
  debug) profile_flag= ;;
  release) profile_flag=--release ;;
  *) printf '%s\n' 'XIM_E2EE_PROFILE must be debug or release.' >&2; exit 2 ;;
esac
target_dir=${CARGO_TARGET_DIR:-target}
case "$target_dir" in
  /*) ;;
  *) target_dir="$(pwd -P)/$target_dir" ;;
esac

case "${1:-}" in
  bindings)
    cargo build $profile_flag --locked --features native-bindings
    case "$(uname -s)" in
      Darwin) library="libxim_e2ee.dylib" ;;
      Linux) library="libxim_e2ee.so" ;;
      *) printf '%s\n' 'Generating bindings requires macOS or Linux.' >&2; exit 2 ;;
    esac
    bindgen=${XIM_E2EE_BINDGEN:-../../node_modules/.bin/uniffi-bindgen-react-native}
    "$bindgen" generate jsi bindings --library --no-format \
      --ts-dir src/react-native/generated --cpp-dir cpp/generated "$target_dir/$profile/$library"
    ;;
  android)
    : "${ANDROID_NDK_HOME:?Set ANDROID_NDK_HOME to the Android NDK directory.}"
    linker=
    for candidate in "$ANDROID_NDK_HOME"/toolchains/llvm/prebuilt/*/bin/aarch64-linux-android26-clang; do
      if test -x "$candidate"; then linker=$candidate; break; fi
    done
    if test -z "$linker"; then
      printf '%s\n' 'The NDK arm64 API 26 compiler was not found.' >&2
      exit 2
    fi
    llvm_bin=$(dirname "$linker")
    export PATH="$llvm_bin:$PATH"
    export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$linker"
    export CARGO_TARGET_AARCH64_LINUX_ANDROID_RUSTFLAGS="-C link-arg=-Wl,-z,max-page-size=16384 ${CARGO_TARGET_AARCH64_LINUX_ANDROID_RUSTFLAGS:-}"
    export CC_aarch64_linux_android="$linker" AR_aarch64_linux_android="$llvm_bin/llvm-ar"
    cargo build $profile_flag --target aarch64-linux-android --locked --features native-bindings
    directory=android/src/main/jniLibs/arm64-v8a
    mkdir -p "$directory"
    install -m 755 "$target_dir/aarch64-linux-android/$profile/libxim_e2ee.so" "$directory/libxim_e2ee.so"
    ;;
  ios)
    cargo rustc $profile_flag --target aarch64-apple-ios --locked --features native-bindings --lib --crate-type staticlib
    cargo rustc $profile_flag --target aarch64-apple-ios-sim --locked --features native-bindings --lib --crate-type staticlib
    temporary=$(mktemp -d "$target_dir/xim-framework.XXXXXX")
    trap 'rm -rf "$temporary"' EXIT HUP INT TERM
    name=XimE2eeFramework.xcframework
    xcodebuild -create-xcframework \
      -library "$target_dir/aarch64-apple-ios/$profile/libxim_e2ee.a" \
      -library "$target_dir/aarch64-apple-ios-sim/$profile/libxim_e2ee.a" \
      -output "$temporary/$name"
    rm -rf "$name"
    mv "$temporary/$name" "$name"
    ;;
  web)
    bindgen=${XIM_E2EE_WASM_BINDGEN:-wasm-bindgen}
    if ! command -v "$bindgen" >/dev/null 2>&1; then
      printf '%s\n' 'Install the wasm-bindgen CLI matching Cargo.lock, or set XIM_E2EE_WASM_BINDGEN.' >&2
      exit 2
    fi
    cargo build $profile_flag --target wasm32-unknown-unknown --locked
    "$bindgen" --target web --out-dir "$target_dir/xim-e2ee-web/$profile" \
      "$target_dir/wasm32-unknown-unknown/$profile/xim_e2ee.wasm"
    ;;
  *)
    printf '%s\n' 'Usage: scripts/build-native.sh bindings|android|ios|web' >&2
    exit 2
    ;;
esac
