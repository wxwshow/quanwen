# 圈问 Quanwen

> 圈一下，接着问。—— Windows 屏幕圈选即问 AI 的桌面工具。

在任意软件的画面上用鼠标圈出一块区域，加画笔或箭头标注，选区旁立刻弹出悬浮对话框，向**你自己配置的视觉模型**提问并继续追问。不存截图、不切窗口、不经任何中转服务器。

| 浅色开始页 | 深色外观与字号 |
| --- | --- |
| ![开始页](docs/screenshots/v0.3-home.png) | ![外观](docs/screenshots/v0.3-appearance-dark.png) |

| 悬浮对话与追问 | 国内服务商预设 |
| --- | --- |
| ![对话](docs/screenshots/v0.3-chat.png) | ![预设](docs/screenshots/v0.3-api-presets.png) |

## 功能

- **圈选即问**：全局快捷键或鼠标侧键唤起圈选；选区旁自动弹出对话窗；画笔 / 箭头标注与撤销；支持**不打字直接按 Enter 发送截图**；流式回答、停止、追问、复制、清空。
- **排版清晰的回答**：Markdown 渲染（标题、列表、表格、引用、代码块一键复制）；流式输出按帧合并，往上翻阅时不会被拽回底部。
- **回答偏好**：可设置回答语言与自定义提示词（System Prompt），四种接口格式各自按规范传递。
- **多张截图一段对话**：对话里点「再圈一张」，新截图随下一个问题发送，适合连续对比几处内容；打开「之后的截图都并入这段对话」后，快捷键圈选也会直接并入。每张截图都留在它所属的问题里，只把最近 3 张原图发给模型，更早的换成文字说明，追问不会越来越慢、越来越贵；快到长度上限时会提前提醒。
- **少操作、可反悔**：粘贴 API 地址自动识别服务商与接口格式；保存后自动试连并告诉你结果；快捷方式、外观与回答偏好改动即保存；清空对话或圈选新区域后都能一键找回上一段对话；回答中途可随时重新圈选或按 Esc 停止，已收到的内容不会丢。
- **触发方式可定制**：键盘与侧键各自支持「按一下 / 按住」；快捷键可录制任意组合键或 F1–F24，自动避开 Windows 系统快捷键；侧键可选后退 / 前进键。
- **自带模型（BYOK）**：OpenAI Chat Completions、阿里云 DashScope 原生、Anthropic Messages、OpenAI Responses 四种接口格式；9 个国内服务商预设 + 自定义网关；全部流式输出。
- **快**：常驻原生 GDI 截屏组件 + 圈选窗口复用，实测冷启动约 150ms、热启动约 110ms 即可圈画；组件缺失或失败时自动回退 Electron desktopCapturer。
- **液态玻璃 × 空间浮岛界面**：顶部悬浮液态玻璃胶囊导航、严格同心圆角几何与透明悬浮圆角对话窗；仅在 AI 思考与回答时亮起柔和光学流光边框；深浅双主题与物理弹簧动效。
- **省流量**：选区以 JPEG 发送、最长边 2048px，只有画了标注才重新导出，体积通常只有 PNG 的几分之一。
- **可读性**：浅色 / 深色 / 跟随系统三主题；全局字号 14–22px 实时调节（外观页滑杆 + 对话窗 A− / A＋），三窗口同步并持久化。
- **隐私**：API Key 经系统 safeStorage 加密后仅存本机；截图与对话只留在内存；只向你填写的地址发送选区裁剪图与问题文本；浏览器预览模式不保存任何 Key。

## 快速开始

环境：Windows 10/11 x64、Node.js 20+（原生组件由系统自带 .NET Framework csc 自动编译）。

```bash
npm install
npm start          # 构建并启动桌面版；也可直接双击「启动圈问.cmd」
```

免安装便携版（复用已安装的 Electron 运行时，不额外下载依赖）：

```bash
npm run pack       # 生成 release/Quanwen-<版本>-win-x64/，双击 Quanwen.exe 即可运行
```

浏览器交互预览（演示画面，不读真实桌面、不调真实 API）：

```bash
npm run preview    # http://127.0.0.1:5173
```

## 自动测试与发布

推送到 `main`、提交 PR 或手动运行 Actions 时，Windows 环境会自动执行 64 项单元测试、24 项 Playwright UI 测试和原生 Electron 冒烟测试。全部通过后会生成便携版 ZIP 与 SHA-256 校验文件，并保留为 7 天的 Actions 构建产物。

推送 `vX.Y.Z` 格式的标签且全部测试通过后，会自动创建 GitHub Release 并上传这两个文件；标签必须与 `package.json` 中的 `version` 一致，带 `-` 的标签会发布为预发布版。例如 `version` 为 `0.3.0` 时：

```bash
git tag v0.3.0
git push origin v0.3.0
```

当前便携版未做代码签名，Windows SmartScreen 可能提示未知发布者；下载后请核对 Release 提供的 SHA-256 校验值。

## 连接你自己的模型

设置 → 模型与 API：选择预设或自定义，填写 Base URL、模型 ID 与 API Key。

| 预设 | 接口格式 | 默认模型 |
| --- | --- | --- |
| 通义千问 · 阿里云百炼 | OpenAI 兼容 | qwen3-vl-plus |
| 通义千问 · DashScope 原生 | dashscope | qwen3-vl-plus |
| 豆包 · 火山方舟 | OpenAI 兼容 | doubao-seed-2-1-pro-260915 |
| 智谱 · GLM | OpenAI 兼容 | glm-4.6v |
| 硅基流动 | OpenAI 兼容 | 自填视觉模型 ID |
| 腾讯混元 · TokenHub | OpenAI 兼容 | hy-vision-2.0-instruct |
| 百度智能云 · 千帆 | OpenAI 兼容 | internvl3-38b |
| Kimi | OpenAI 兼容 | 仅限非思考视觉模型 |
| 自定义服务 / API 网关 | 四种格式任选 | — |

约束与保护：远程地址强制 HTTPS（仅 localhost / 127.0.0.1 / [::1] 允许 HTTP）；更换服务地址后不会沿用旧 Key；纯文本模型不能读图；暂不支持必须回传思考历史的模型。

## 测试

```bash
npm test             # 单元测试：协议转换、系统提示词、快捷键解析、输入校验、配置串行写入等
npm run test:ui      # 24 项 Playwright UI 用例（Edge）
npm run test:desktop # 原生 Electron 全流程冒烟：加密存 Key、跨域换 Key 防护、四协议本机模拟、圈选计时、外观持久化
```

## 项目结构

```
electron/            主进程（CJS）：窗口、全局键鼠钩子、截屏组件管理、四协议流式请求
  main.cjs           窗口、IPC、圈选与对话流程
  api.cjs            四协议请求构造与流式解析
  settings.cjs       设置校验、回答偏好与系统提示词
  config-store.cjs   配置文件串行、原子写入
  screen-grab.cjs    常驻截屏组件的进程管理
  MouseHook.cs       原生全局键鼠钩子源码
  ScreenGrab.cs      常驻 GDI 截屏组件源码
  build-mouse-hook.cjs  用系统 csc 增量编译上述组件
src/                 渲染层：开始页 / 设置 / 圈选 / 对话，原生 ESM + CSS 变量双主题
  providers.json     服务商预设与接口格式定义
  rules.json         主进程与渲染层共用的规则（字号、主题、图片、超时、长度上限）
  markdown.js        安全的轻量 Markdown 渲染
  ui.js              各窗口共用的提示条、窗口按钮、复制
  appearance.js      主题与字号的实时应用
  motion.js          统一动效、可打断过渡与减少动态效果支持
scripts/pack-portable.cjs  免安装便携版打包
tests/               单元、Playwright UI、原生桌面冒烟
.github/workflows/   Windows 自动测试、便携版打包与 Release 发布
```

## 构建说明

`assets/*.exe` 不入仓库：`npm run build` 会按源码 mtime 增量编译 `Quanwen.MouseHook.exe` 与 `Quanwen.ScreenGrab.exe`。截屏组件以物理像素接收 `grab` 命令、回传 JPEG 字节，父进程退出时自动随之退出；任何失败都回退 desktopCapturer，不影响核心流程。

## 隐私与边界

圈问只提供一个工具：不内置任何 API Key，不设中转服务器，不做遥测。你的选区、标注与问题只发往你自己填写的模型地址；Key 加密存本机，可随时移除。AI 也可能出错，请核实重要信息。

## 许可证

圈问以 [GNU GPL v3.0 或更高版本](LICENSE) 开源。你可以自由使用、修改和再分发；分发修改后的版本时，也需要以同样的许可证公开源代码。
