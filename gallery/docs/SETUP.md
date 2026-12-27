# PocketGallery Setup & Build Guide

## 1. Prerequisites

| Tool | Recommended Version | Notes |
|---|---|---|
| **Node.js & npm** | Node 22.x / npm 12.x | Supports TypeScript stripping for `npm test` (`--experimental-strip-types`) |
| **Java JDK** | **JDK 17** (e.g., Eclipse Adoptium `17.0.13-hotspot`) | Required for Android Gradle plugin compatibility |
| **Android SDK & NDK** | Build Tools `37.0.0`, NDK `27.1.12297006`, `platform-tools` (`adb`) | API 24–37 |
| **Rust Toolchain** | `rustc` / `cargo` + `aarch64-linux-android` | `rustup target add aarch64-linux-android` |

---

## 2. Install Dependencies

```bash
cd gallery
npm install
```

---

## 3. Build & Test the Rust Core

Run host SQLite, indexing, cache, custom album, and 30-day trash tests:

```bash
cd rust
cargo test
```

Cross-compile the stripped ARM64 shared library (`libpocketgallery_core.so`) when modifying `rust/src/`:

### Linux / macOS
```bash
export CC_aarch64_linux_android="$ANDROID_HOME/ndk/27.1.12297006/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android24-clang"
export AR_aarch64_linux_android="$ANDROID_HOME/ndk/27.1.12297006/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-ar"
cargo build --release --target aarch64-linux-android
cp target/aarch64-linux-android/release/libpocketgallery_core.so ../modules/pocketgallery-native/android/src/main/jniLibs/arm64-v8a/
```

### Windows (PowerShell)
```powershell
$ndkBin = "$env:LOCALAPPDATA\Android\Sdk\ndk\27.1.12297006\toolchains\llvm\prebuilt\windows-x86_64\bin"
$env:CC_aarch64_linux_android = "$ndkBin\aarch64-linux-android24-clang.cmd"
$env:AR_aarch64_linux_android = "$ndkBin\llvm-ar.exe"
cargo build --release --target aarch64-linux-android
Copy-Item "target\aarch64-linux-android\release\libpocketgallery_core.so" "..\modules\pocketgallery-native\android\src\main\jniLibs\arm64-v8a\libpocketgallery_core.so" -Force
```

---

## 4. Generate Android Project & Build Release APK

### Linux / macOS
```bash
npx expo prebuild --platform android --no-install
cd android
export JAVA_HOME=/path/to/jdk-17
./gradlew assembleRelease --no-daemon
```

### Windows (PowerShell)
```powershell
npx expo prebuild --platform android --no-install
Set-Location android
$env:JAVA_HOME = 'C:\Program Files\Eclipse Adoptium\jdk-17.0.13-hotspot'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:EXPO_NO_TELEMETRY = '1'
.\gradlew.bat assembleRelease --no-daemon
```

Release APK output:
- `android/app/build/outputs/apk/release/app-release.apk`

Install directly onto a USB-connected Android device:

```bash
adb install -r android/app/build/outputs/apk/release/app-release.apk
```

---

## 5. Run Verification Checks

```bash
npm run typecheck
npm test
```
