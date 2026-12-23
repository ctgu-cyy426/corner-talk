# CornerTalk

藏在桌面一角、随点随聊的个人 AI 助手。右下角一枚悬浮图标，点一下或按全局热键，桌面弹出圆角气泡窗口，
所有对话只保存在本机。

| | macOS 版 | Windows 11 版 |
| --- | --- | --- |
| 位置 | 仓库根目录（Swift 源码） | [`win/`](win/) |
| 形态 | SwiftUI + AppKit 原生应用 | Electron 应用（免安装目录，双击 `CornerTalk.exe`） |
| 最低系统 | macOS 14 | Windows 11 |
| 分支 | `main` | `windows` |
| 说明 | 设计基线见 [`.docs/corner_talk.md`](.docs/corner_talk.md) | 详见 [`win/README.md`](win/README.md) |

两份实现共用同一套设计思路与数据模型，但**各自独立**：Windows 版不修改任何 Swift 源码，macOS 版也不需要反向同步 Windows 的新增能力。

## 功能概览

- **悬浮入口**：右下角图标（可拖动、锁定、恢复默认位置）、气泡窗口、无边框八方向缩放、图钉固定、位置与尺寸记忆、点击外部自动收起
- **系统集成**：全局热键、菜单栏 / 系统托盘、登录时自启动、命令行与协议唤起、单实例
- **对话**：流式回答、停止、失败重试、原地重新生成、用户消息编辑重发、整轮删除、上下文分隔线、会话置顶与重命名
- **检索与导出**：标题与正文全文搜索（FTS5 trigram，短词回退 LIKE）、Markdown 导出与整段复制
- **输入辅助**：多行自适应输入框、粘贴 / 拖放 / 选择图片（单条最多 4 张）、一键带入剪贴板、斜杠快捷指令
- **模型**：DeepSeek、豆包（火山方舟）、自定义 OpenAI 兼容服务商、本机 Ollama / LM Studio；深度思考开关、图片输入（Vision）、带费用确认的连接测试
- **外观**：极光玻璃 / 暖纸奶油 / 午夜石墨三套主题，聊天字号 100%—140% 可调

## 支持的服务商

| 服务商 | Base URL | 备注 |
| --- | --- | --- |
| DeepSeek | `https://api.deepseek.com` | 预置 `deepseek-flash`、`deepseek-v4-pro`，使用前确认账号权限 |
| 豆包 · 火山方舟 | `https://ark.cn-beijing.volces.com/api/v3` | model ID 需填写已开通的模型 |
| 自定义 | 任意 OpenAI 兼容地址 | 公网强制 HTTPS，仅 `localhost` / `127.0.0.1` / `::1` 放行 HTTP |
| 本机 | Ollama / LM Studio | 允许 API Key 留空 |

统一使用 OpenAI 兼容 Chat Completions 协议。

## macOS 版：构建与测试

要求 macOS 14+、Xcode 26、Swift 6。依赖由 SPM 精确锁定：GRDB.swift 7.12.1、swift-markdown-ui 2.4.1。

```bash
make build   # swift build
make test    # 运行 corner_talk_tests/ 中的 Swift Testing 测试
make check   # 不依赖 XCTest 的核心协议检查（scripts/check_core.swift）
make icon    # 由 resources/AppIcon.png 生成 AppIcon.icns
make app     # 生成临时签名的 build/macos/CornerTalk.app
```

同时维护 Swift Package 与 `corner_talk.xcodeproj` 两个工程。

## Windows 11 版：构建与测试

```bash
cd win
npm install          # Electron 二进制下载失败时：ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js
npm start            # 开发模式（环境中不能设置 ELECTRON_RUN_AS_NODE=1）
npm test             # 70 项单元测试（node:sqlite + 纯 Node 依赖注入，不访问真实网络）
npm run package      # 生成 out/CornerTalk-win32-x64 免安装目录（约 289 MB）
```

技术栈：Electron 45（Chromium 156 / Node 24）+ `node:sqlite`（含 FTS5 trigram）+ markdown-it 15。
渲染层不直接访问 Node 能力，全部经 `preload.js` 暴露的 `window.cornerTalk` 调用。

## 目录结构

```
app/                      macOS 应用入口与状态中枢（AppState，MainActor）
core/                     网络（URLSession + SSE）、存储（GRDB）、安全（Keychain）、模型
design/                   主题
features/                 界面：chat / conversations / settings
windows/                  macOS 工程的窗口几何与热键（与操作系统无关，不是 Windows 版）
resources/                图标与 Info.plist
corner_talk_tests/        Swift Testing 测试
scripts/                  核心协议检查脚本
win/                      Windows 11 专属实现（Electron）
  ├─ main.js / preload.js 主进程与安全桥
  ├─ src/main/            业务中枢、SQLite 存储、命令表、密钥、附件、窗口
  ├─ src/renderer/        聊天窗 / 设置页 / 悬浮图标
  ├─ src/shared/          OpenAI 兼容客户端、SSE、上下文构建、联网工具、主题
  ├─ test/                单元测试
  └─ scripts/             打包与图标生成
```

## 数据与安全

- **聊天记录本地明文保存**，不上传、不同步、不做云端备份；没有账号体系，没有遥测。
  - macOS：`~/Library/Application Support/CornerTalk/chat.sqlite`
  - Windows：`%APPDATA%\CornerTalk\`（`chat.sqlite`、`preferences.json`、`secrets.json`、`attachments/`）
- **API Key 单独加密存放**，不进入 SQLite、偏好设置、日志或仓库：macOS 用 Keychain，Windows 用 DPAPI（`safeStorage`）。
- 首次向公网服务商发送请求、以及服务地址变更后，会先确认「上下文发送、本地明文保存、API 计费」并记住同意状态；本机端点不弹确认。
- 外部链接交给系统浏览器打开，回答不自动加载远程图片。
- 无密钥进入仓库，测试不访问真实服务商，不自动创建付费请求。

## 两个版本的差异

Windows 版按 Windows 使用习惯做了调整，并新增了几项能力：

| 能力 | macOS 版 | Windows 11 版 |
| --- | --- | --- |
| 模型列表 | 手动添加 | 可「检测可用模型」从服务商 `/models` 一键添加 |
| 删除模型 | 历史引用的模型仅允许停用 | 任意模型可删除，会话与消息自动迁移到其他可用模型（保留 `actualModel`） |
| 模型不可用 | 提示进入设置 | 列出每个模型不可用的原因并提供一键修复；默认模型自动落到可用模型 |
| 联网搜索 | 不做 | 支持 DeepSeek 服务端联网搜索与阅读链接（默认开启，工具被拒自动降级） |
| 带入选中文本 | macOS Services | 命令行 `--send` / `--new` / `--toggle` 与 `cornertalk://` 协议 |
| 登录时启动 | `SMAppService` | `app.setLoginItemSettings`（仅打包后的 exe 可用） |
| API Key | Keychain | DPAPI |

完整的对照表见 [`win/README.md`](win/README.md)。

## 已知边界

- macOS 版明确不做：云同步、多账号、知识库、浏览器自动化、网页账号登录、自动更新、上架与分发；
  当前未实现 Anthropic 原生协议、采样参数配置、会话数据导入、代码语法高亮。
- macOS 版目前没有独立 UI 测试目标，界面与系统集成依靠手工验收；`.docs/corner_talk.md` 记录的验收项
  不代表全部已在真机验证，文档本身也说明了这一点。
- Windows 版尚未在真机确认：图标拖拽与锁定、八方向缩放、失焦收起与图钉、全局热键占用、托盘、开机启动、
  `cornertalk://` 唤起、多显示器高 DPI、输入法、真实服务商的流式与联网返回。

## 文档

- [`.docs/corner_talk.md`](.docs/corner_talk.md) —— macOS 版实施计划、功能范围与验收基线（设计思路的权威来源）
- [`win/README.md`](win/README.md) —— Windows 11 版的运行、构建、打包与平台适配说明
- 官方参考：[DeepSeek API](https://api-docs.deepseek.com/)、
  [火山方舟 OpenAI 兼容接口](https://docs.volcengine.com/docs/ark/compatible-with-openai-sdk)、
  [SMAppService](https://developer.apple.com/documentation/servicemanagement/smappservice)

模型名称与权限会变化，使用前请核对官方文档；模型 ID 在设置中可编辑，不依赖写死的旧型号。
