# Android 交付说明（真实状态 + 可复用指令）

> 这份文档只写实测结果。没跑通的步骤会写明「卡在哪、缺什么」，不写成「应该可以」。

## 1. 现在能确定的事实

| 项 | 状态 | 证据 |
| --- | --- | --- |
| Capacitor 版本对齐 | ✅ `@capacitor/cli` 8.6.3 / `core` 8.1.0 / `android` 8.1.0 | `npx cap --version` |
| Web 产物注入原生工程 | ✅ 0.7 秒完成 | `npx cap sync android` → `Copying web assets from dist to android\app\src\main\assets\public` |
| PWA 资源进 APK | ✅ `icon-192.png` / `icon-512.png` / `index.html` 都在 `assets/public` | 目录列表 |
| Gradle Wrapper JAR | ✅ 已从旧开发包补回并**取消忽略**（43,583 字节） | `android/gradle/wrapper/gradle-wrapper.jar`；`android/.gitignore` 里那行已注释 |
| JDK | ✅ 21.0.10 | `C:\Program Files\Eclipse Adoptium\jdk-21.0.10.7-hotspot` |
| **Android SDK** | ❌ **本机没有** | `ANDROID_HOME` / `ANDROID_SDK_ROOT` 为空；常见路径（`%LOCALAPPDATA%\Android\Sdk`、`C:\Android\Sdk`、`D:\Android\Sdk`）都不存在 |
| **Gradle 发行版缓存** | ❌ **已损坏**（zip 尾缺失，像是半截下载） | `assembleDebug` 报 `java.util.zip.ZipException: zip END header not found`，指向 `~/.gradle/wrapper/dists/gradle-8.11.1-all/.../gradle-execution-8.11.1.jar` |
| WSL Ubuntu | ❌ 不可用 | `wsl -d Ubuntu` 报 `ERROR_PATH_NOT_FOUND`（VHD 丢了），所以「用 WSL 里的 SDK」这条路断了 |

**结论**：代码侧该做的都做了（版本对齐、wrapper 入库、assets 同步），
**卡点是环境**——要装 Android SDK（`platforms;android-35` + `build-tools;35.0.0`，约 1.2 GB），
并让 Gradle 重新下载 8.11.1 发行版（约 130 MB）。

---

## 2. 装好 SDK 后，一条命令出 APK

```powershell
# 0) 先设 JDK
$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-21.0.10.7-hotspot"

# 1) 装 SDK（只需一次）
#    下载 commandline-tools：https://developer.android.com/studio#command-tools
#    解压到 D:\Android\Sdk\cmdline-tools\latest，然后：
$env:ANDROID_HOME = "D:\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
& "$env:ANDROID_HOME\cmdline-tools\latest\bin\sdkmanager.bat" --licenses
& "$env:ANDROID_HOME\cmdline-tools\latest\bin\sdkmanager.bat" "platform-tools" "platforms;android-35" "build-tools;35.0.0"

# 2) 每次出包
cd "D:\Agent workspace\deepseek-harness\GitHub program\gift-APK-reconciled"
npm run build
npx cap sync android
cd android
.\gradlew.bat assembleDebug
# 产物：android\app\build\outputs\apk\debug\app-debug.apk
```

装了 SDK 之后 `android/local.properties` 会被 Gradle 自动写出来（内容是 `sdk.dir=...`），不用手写。

---

## 3. 关于签名（重要）

- **不要再用仓库历史里的 `android/upload-keystore.jks`**。它曾经被提交到公开仓库（提交 `2179ad5`），
  已经视为泄露；旧仓库的完整历史里仍然能翻出来。
- 这个文件已从索引移除并加进 `.gitignore`（`*.jks` / `*.keystore` / `android/keystore.properties`），
  但**历史里还在**，所以正确做法是**重新生成一把新密钥**：

```powershell
keytool -genkeypair -v -keystore android/release-keystore.jks -alias xlgift `
  -keyalg RSA -keysize 2048 -validity 10000
```

然后把 `android/keystore.properties`（本地，不入库）写成：

```properties
storeFile=release-keystore.jks
storePassword=<你刚设的>
keyAlias=xlgift
keyPassword=<你刚设的>
```

`android/app/build.gradle` 已经会读这份 properties（第 44/46 行），不需要改构建脚本。

---

## 4. 关于 API 地址（原生端最容易踩的坑）

原生 APK 里没有 `/api` 同源代理，所以必须给绝对地址：

- 构建时：`.env.production` 里 `VITE_API_BASE_URL_MOBILE=https://你的后端域名/api`
- 没配的话，`scripts/check-native-env.mjs` 会拦住构建（这是既有设计，别绕过）

如果暂时没有可用的后端，**Web 端仍可离线使用**：日记、愿望、心情都会先写 localStorage
（`context.tsx` 的本地态），联网后再同步。但「拇指之吻」和「想你了」推送依赖后端，必须联网。

---

## 5. 我没做的那部分（如实说明）

上一轮有个子任务（Android + PWA 安装交付）**没有被我执行**。已完成的只有 PWA 那一半：

- ✅ `public/manifest.webmanifest` + `public/sw.js` + 192/512 图标，`display: standalone`，带三个快捷方式
- ✅ SW 只缓存应用壳，`/api/` 请求永不进 Cache（`sw.js` 里有明确分支）
- ✅ 「添加到主屏幕」后是全屏无地址栏，`theme-color` 已设

Android 那一半卡在 SDK，不是代码问题。SDK 一到位，上面第 2 节的命令就能出 `app-debug.apk`。
