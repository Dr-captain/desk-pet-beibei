# Desk Pet

> [!IMPORTANT]
> **项目来源与致谢**
>
> Desk Pet 参照 Clack Clack 的键鼠同步桌宠交互重新实现，是一个独立的非官方项目。感谢原作者 **Chingyim** 的设计与创作，也向原作所致谢的抖音创作者 **米粒** 致意。 [Clack Clack 原作](https://github.com/Chingyim/Clack-Clack) · [作者主页](https://github.com/Chingyim)

Desk Pet 是一款支持 macOS 和 Windows 的桌宠。你敲键盘时，它会跟着伸爪。移动鼠标时，它会转头看过去。闲下来，它会打瞌睡。

![银灰长毛猫 Domi 坐在键盘前，旁边放着鼠标](preview/domi.png)

## 功能

- 七只可切换的桌宠，包括小狗汉堡、Domi、炭灰猫、奶油重点色猫、橘色虎斑、小企鹅和 beibei。
- 跟随键鼠的实时动作，支持鼠标点击、上下滚轮、眨眼、呼吸、伸爪和闲置睡眠。
- 可拖动的透明置顶窗口，带大小调节、点击穿透和状态图标开关。
- 可切换 ANSI 或德语 QWERTZ 键盘布局，还可设置键帽印字、输入提示、隐私模式和减少动效。

<details>
<summary>查看其他角色和设置界面</summary>

![Q 版汉堡坐在键盘前](preview/hambao.png)

![炭灰猫、奶油重点色猫、橘色虎斑和小企鹅](preview/companions.png)

![beibei 坐在键盘前](preview/mine.png)

![浅色与深色的桌宠设置页](preview/settings.png)

</details>

## 安装与使用

从发布页下载对应系统的安装包。 [下载 Desk Pet](https://github.com/poto-aa/desk-pet/releases/latest)

覆盖安装后，可以在桌宠设置页底部核对当前运行的版本号。

桌宠轮廓外的透明区域可以点击到后方应用。角色、键盘和鼠标图案仍可拖动或右键打开菜单。「设置 → 桌面 → 全窗点击穿透」会让整个窗口都可穿透。

### Windows 10 / 11（x64）

1. 下载并运行 `-setup.exe`。如果电脑缺少 WebView2，安装程序会尝试联网安装。 [Tauri 的 WebView2 安装说明](https://v2.tauri.app/distribute/windows-installer/#webview2-installation-options)
2. 启动 Desk Pet 后，右键桌宠或任务栏通知区域的桌宠图标，选择「设置…」。图标可能折叠在通知区域的上箭头菜单里。

覆盖升级时，先从通知区域图标或桌宠的右键菜单选择「退出桌宠」，再运行新版安装程序。

Windows 版的键鼠跟随在正常登录的桌面中无需单独授权。锁屏或切换到 UAC 安全桌面时，键鼠响应可能暂时中断。 [Windows 输入 API 说明](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getasynckeystate)

在「设置 → 桌面」可关闭「显示通知区域图标」。隐藏图标时会同时关闭点击穿透，可右键桌宠重新打开设置。

### macOS 12 及以上（Apple 芯片、Intel）

> [!IMPORTANT]
> 请开启「输入监控」，让桌宠在你使用其他应用时也能响应按键。

1. 打开通用 `.dmg`，把 Desk Pet 拖到「应用程序」并从那里启动。
2. 在 Desk Pet 的「设置 → 动效与隐私 → 输入监控」点「打开系统设置」。macOS 13 及以上的路径是「隐私与安全性 → 输入监控」，macOS 12 的路径是「系统偏好设置 → 安全性与隐私 → 隐私 → 输入监控」。 [Apple 输入监控说明](https://support.apple.com/guide/mac-help/mchl4cedafb6/mac)
3. 打开 Desk Pet 的权限。如果列表中没有 Desk Pet，点击「+」添加 `/Applications/Desk Pet.app`。如果系统提示退出并重新打开 Desk Pet，按提示重启应用以应用授权。

**覆盖升级。** 先从菜单栏图标或桌宠的右键菜单选择「退出桌宠」，再把新版拖到「应用程序」并选择替换。安装后从「应用程序」打开新版。

**开关已打开但桌宠仍不响应。** 退出 Desk Pet，在系统的「输入监控」列表中移除旧的 Desk Pet 条目。点击「+」，选中 `/Applications/Desk Pet.app` 并打开它的权限，再启动 Desk Pet。

右键桌宠或点击菜单栏图标可打开设置。隐藏菜单栏图标时会同时关闭点击穿透。

### 输入提示

打开「设置 → 键鼠 → 输入提示」后，按键提示会显示在键位附近，鼠标点击和滚动方向会显示在画面里的鼠标正上方。连续滚动会续期，换方向时会更新为「向上滚动」或「向下滚动」。暂停跟随或开启隐私模式时会隐藏提示。

macOS 进入系统安全输入时，桌宠会自动闭眼并暂停采样和显示按键。系统退出安全输入后，桌宠会自动恢复。覆盖范围取决于当前应用是否启用系统安全输入。 [Apple 安全输入说明](https://developer.apple.com/library/archive/technotes/tn2150/_index.html)

### 键盘敲击声

桌面版在「设置 → 键鼠」提供「机械键盘音效」开关和「敲键音量」滑块。关闭音效时会保留音量设置，音量调至 0% 也可静音。暂停跟随、开启隐私模式或进入系统安全输入时，敲击声会自动暂停。

「设置 → 键鼠 → 今日敲键次数」按本地日期统计桌宠检测到的按键。按住一个键只计一次，暂停跟随、隐私模式和系统安全输入期间暂停计数。本机保存日期和总数，重开应用可继续累计。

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

在 `src/settings/types.ts` 注册角色 ID 和显示名，在 `src/ui/settings-panel.ts` 登记头像。`src/pet/characters.ts` 把角色 ID 关联到骨架、动作、外观和命中轮廓。体型和动作相近的角色可以复用现有实现。

角色可以通过 `createMotion` 接入自己的动作，例如 `src/pet/motion/hambao.ts` 的抚摸摇尾。动作可读取点击、悬停和打字信号，并计算自己的姿态。在 `src/render/` 实现外观，按体型定义命中区域。共用的姿态引擎处理输入优先级，画面和命中区域使用同一帧姿态。新增动作时，验证它与打字、唤醒和切换角色同时发生时如何交接。

## 许可证

Desk Pet 使用 [MIT 许可证](LICENSE)。

机械键盘录音由 bigmonmulgrew 录制，采用 CC0 许可。随应用附带的版本经过裁剪、单声道混合和音量调整。 [Freesound 原始录音](https://freesound.org/people/bigmonmulgrew/sounds/378085/)
