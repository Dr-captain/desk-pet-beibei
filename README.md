# Desk Pet

> [!IMPORTANT]
> **项目来源与致谢**
>
> Desk Pet 参照 Clack Clack 的键鼠同步桌宠交互重新实现，是一个独立的非官方项目。感谢原作者 **Chingyim** 的设计与创作，也向原作所致谢的抖音创作者 **米粒** 致意。 [Clack Clack 原作](https://github.com/Chingyim/Clack-Clack) · [作者主页](https://github.com/Chingyim)

Desk Pet 是一款支持 macOS 和 Windows 的桌宠。你敲键盘时，它会跟着伸爪。移动鼠标时，它会转头看过去。闲下来，它会打瞌睡。

![银灰长毛猫 Domi 坐在键盘前，旁边放着鼠标](preview/domi.png)

## 功能

- 五只可切换的桌宠，包括 Domi、炭灰猫、奶油重点色猫、橘色虎斑和小企鹅。
- 跟随键鼠的实时动作，支持鼠标点击、上下滚轮、眨眼、呼吸、伸爪和闲置睡眠。
- 可拖动的透明置顶窗口，带大小调节、点击穿透和状态图标开关。
- 可切换 ANSI 或德语 QWERTZ 键盘布局，还可设置键帽印字、输入提示、隐私模式和减少动效。

<details>
<summary>查看其他角色和设置界面</summary>

![炭灰猫、奶油重点色猫、橘色虎斑和小企鹅](preview/companions.png)

![浅色与深色的桌宠设置页](preview/settings.png)

</details>

## 安装与使用

### Windows 10 / 11（x64）

1. 登录 GitHub，打开最近一次成功的 **Windows x64** 构建，在 **Artifacts** 中下载 `desk-pet-windows-x64`。 [Windows x64 构建记录](https://github.com/poto-aa/desk-pet/actions/workflows/windows.yml)
2. 解压下载的 ZIP，运行里面的 `-setup.exe`。如果电脑缺少 WebView2，安装程序会尝试联网安装。 [Tauri 的 WebView2 安装说明](https://v2.tauri.app/distribute/windows-installer/#webview2-installation-options)
3. 启动 Desk Pet 后，右键桌宠或任务栏通知区域的桌宠图标，选择「设置…」。图标可能折叠在通知区域的上箭头菜单里。

在「设置 → 桌面」可关闭「显示通知区域图标」。隐藏图标时会同时关闭点击穿透，可右键桌宠重新打开设置。

### macOS 12 及以上（Apple 芯片、Intel）

打开通用 `.dmg` 并安装 Desk Pet。首次运行时，在「隐私与安全性 → 输入监控」中授权。macOS 12 从「系统偏好设置 → 安全性与隐私 → 隐私」进入。

右键桌宠或点击菜单栏图标可打开设置。隐藏菜单栏图标时会同时关闭点击穿透。

### 输入提示

打开「设置 → 键鼠 → 输入提示」后，按键提示会显示在键位附近，鼠标点击和滚动方向会显示在画面里的鼠标正上方。连续滚动会续期，换方向时会更新为「向上滚动」或「向下滚动」。暂停跟随或开启隐私模式时会隐藏提示。

## 本地开发

### 浏览器预览

需要 Node.js 和 npm。在项目根目录运行以下命令。

```bash
npm ci
npm run dev
```

打开终端输出的本地地址。页面内的键鼠事件可以驱动桌宠，右键舞台可以打开设置。

### 桌面版

除 Node.js 和 npm 外，桌面版需要 Rust 工具链和各平台的编译工具。macOS 需要 Xcode 命令行工具，Windows 需要 Microsoft C++ Build Tools 和 WebView2。 [Tauri 开发环境说明](https://v2.tauri.app/start/prerequisites/)

在项目根目录运行以下命令。

```bash
npm ci
cargo install tauri-cli --locked
cargo tauri dev
```

### 检查与打包

```bash
npm run typecheck
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

#### macOS 通用安装包

生成通用 DMG 前，先安装两个 Rust 目标，然后运行 Tauri 构建。

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
cargo tauri build --target universal-apple-darwin
```

DMG 位于 `src-tauri/target/universal-apple-darwin/release/bundle/dmg/`。

#### Windows x64 安装包

在 Windows 上准备好桌面开发环境后，运行以下命令。

```powershell
rustup target add x86_64-pc-windows-msvc
cargo tauri build --target x86_64-pc-windows-msvc -- --locked
```

`-setup.exe` 位于 `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`。该流程生成未签名的、按当前用户安装的 NSIS 安装包。 [Tauri Windows 安装包文档](https://v2.tauri.app/distribute/windows-installer/)

## 代码结构

| 路径 | 职责 |
| --- | --- |
| `src/core/` | 弹簧积分、时间平滑和数学工具 |
| `src/input/` | 浏览器输入、桌面交互和原生 IPC |
| `src/pet/` | 角色姿态、行为状态和抚摸区域 |
| `src/render/` | Canvas 角色、键盘、鼠标和画面反馈 |
| `src/scene/` | 舞台坐标、透视投影和键位映射 |
| `src/settings/`、`src/ui/` | 设置模型、窗口同步和设置界面 |
| `src-tauri/` | 原生窗口、全局输入采样、菜单及设置持久化 |

### 动作和渲染

输入先更新姿态，再由 Canvas 绘制角色、键鼠和气泡。头部与视线通过按时间计算的指数平滑跟随目标，爪子通过阻尼弹簧移动。按下键时，爪子的弹簧参数会切换到更快的一组。空闲键盘由离屏 Canvas 缓存，打字时再更新键帽状态。

### 新增角色

在 `src/settings/types.ts` 注册角色，在 `src/render/` 添加外观，并在 `src/ui/settings-panel.ts` 注册头像。猫共用姿态逻辑和绘制框架，小企鹅使用单独的绘制模块。
