# CornerTalk 全量功能增强计划

## 概述

围绕 CornerTalk「桌面一角、随点随聊、本地优先」的核心定位，按数据层 -> 协议与状态层 -> 窗口与界面层 -> 测试验证的依赖顺序，一次性落地以下 9 项功能增强，并顺带修复版本号硬编码与复制状态未复原两处细节问题。

## 关键变更

### 1. 数据模型与 SQLite v2 迁移
- **目标文件**：`core/models/records.swift`、`core/storage/chat_store.swift`、`core/storage/attachment_store.swift`（新增）
- **模型扩展**：
  - `ProviderKind` 新增 `.custom`（OpenAI 兼容自定义服务商）。
  - `ModelRecord` 新增 `supportsVision: Bool = false`。
  - `ConversationRecord` 新增 `isPinned: Bool = false`、`thinkingEnabled: Bool = false`。
  - `MessageRole` 新增 `.divider`（上下文分隔线）；`MessageRecord` 新增 `attachments: [MessageAttachment] = []`（存储附件元信息：`id`、`filename`、`mimeType`、`width`、`height`）。
  - 新增 `PromptTemplate` 记录类型（`id`、`title`、`subtitle`、`slashCommand`、`symbol`、`template`、`pinnedToWelcome`、`sortOrder`），仅作为轻量输入前缀模板，不改动全局 System Prompt。
- **数据库迁移 `"v2_enhancements"`**（保留 `"initial_schema"` 不变，确保已有数据无缝升级）：
  - 为 `models`、`conversations`、`messages` 添加新列并设置合理默认值。
  - 创建 `prompts` 表，预置现有 3 张欢迎页模板（`/idea`、`/polish`、`/debug`）与常用翻译模板（`/tr`）。
  - 创建 `messages_fts`（FTS5 `trigram`）虚拟表与同步触发器；`ChatStore.searchConversations(query:)` 在关键词长度 >= 3 时走 FTS5，1-2 字符时回退 `LIKE`，合并标题与正文匹配结果并返回命中摘要，确保中英文任意长度都准确命中。
- **附件本地存储（`AttachmentStore`）**：
  - 图片保存在 `Application Support/CornerTalk/attachments/`，落盘前等比缩放至最长边 <= 1600px 并压缩（JPEG 0.82 或保留透明通道的 PNG），单条消息上限 4 张。
  - 删除单轮消息或整个会话时，同步清理对应本地图片文件。

### 2. 网络协议、本地模型与测试连接
- **目标文件**：`core/network/chat_client.swift`、`core/network/sse_parser.swift`、`core/models/records.swift`
- **端点与鉴权**：
  - `ChatClient.endpoint(_:)` 对公网继续强制 `https://`，仅对 `localhost`、`127.0.0.1`、`::1` 放行 `http://`；仍拒绝 URL 内凭据、query 与 fragment。
  - 本地端点允许 API Key 留空，留空时不附带 `Authorization` 请求头；公网端点仍强制要求 Keychain 密钥。
- **多模态与深度思考请求编码**：
  - `WireMessage.content` 改为 `WireContent` 枚举：纯文本仍编码为字符串，含图片时编码为 OpenAI 兼容数组（`text` + `image_url` data URI）。
  - `ChatClient.request` 增加 `thinkingEnabled: Bool`：当 `model.supportsThinking == true` 时发送 `thinking: { "type": thinkingEnabled ? "enabled" : "disabled" }`；为 `false` 时不发送 `thinking` 字段。
  - `CompletionChunk` 兼容解析 `reasoning_content` 与 `reasoning` 字段。
- **测试连接**：
  - 新增 `ChatClient.testConnection(provider:model:key:)`，发送极短探活请求（15 秒超时），返回耗时（ms）或统一错误提示。
- **上下文构建与透明化**：
  - `ContextBuilder.build` 遇到最后一条 `role == .divider` 消息后仅取其后的完整成功轮次（含历史图片附件）。
  - 新增 `ContextBuilder.inspect(messages:draft:)`，输出当前携带轮次数、字符数与上限占比，供输入框底部实时展示。

### 3. 状态中枢、消息编辑/重发/删除与 Markdown 导出
- **目标文件**：`app/app_state.swift`、`core/storage/markdown_exporter.swift`（新增）
- **状态与偏好**：
  - `AppState` 新增 `isPinned`（图钉固定）、`draftAttachments`（待发图片）、`prompts`、`searchSnippets`（全文搜索命中摘要）、`searchFocusRequest`、`modelPickerRequest`。
  - 会话列表排序调整为 `isPinned DESC, updatedAt DESC`。
- **消息互动能力**：
  - **重新生成**：最后一条助手消息（无论完成、失败、取消或中断）支持原地重新生成，复用该轮用户文本与图片附件。
  - **编辑并重发**：编辑用户消息并重发；若为历史中间轮次，弹窗确认将删除该轮之后的消息后再重新生成。
  - **删除单轮 / 删除分隔线**：按 `turnID` 删除用户+助手消息并清理附件；可随时移除上下文分隔线。
  - **插入上下文分隔线**：向当前会话追加一条 `.divider` 记录，不触发请求。
- **服务商与模型生命周期**：
  - 支持新增、编辑自定义服务商；未被模型或历史消息引用的自定义服务商允许删除，已引用的仅停用。
- **Markdown 导出**：
  - `MarkdownExporter` 将会话格式化为带标题、时间、轮次问答与可选 `<details>` 思考过程的 `.md` 文本，支持「导出为 .md 文件（NSSavePanel）」与「复制整段为 Markdown」。

### 4. 窗口交互升级与 macOS 系统服务
- **目标文件**：`windows/window_coordinator.swift`、`windows/window_placement.swift`、`app/corner_talk_app.swift`、`resources/info.plist`
- **图钉固定（Pin）**：
  - `state.isPinned == true` 时，外部鼠标点击不再触发自动收起；Esc、顶栏收起按钮、悬浮图标与全局快捷键仍可正常收起。
- **窗口拖拽缩放与尺寸记忆**：
  - 聊天面板加入 `.resizable` 样式与合理最小/最大尺寸约束（无侧栏最小 `380x440`，含侧栏最小 `560x440`）。
  - 监听 `windowDidResize`，将不含侧栏的基础宽高持久化至 `UserDefaults`（默认 `460x640`）；切换侧栏时基于基础宽度增减 `180pt`，保持锚定并在 `visibleFrame` 内钳制。
- **应用内快捷键**：
  - 聊天窗口聚焦时支持：`Cmd+N` 新建对话、`Cmd+\` 切换侧栏、`Cmd+F` 展开侧栏并聚焦搜索、`Cmd+M` 切换模型、`Cmd+Shift+P` 图钉固定、`Cmd+K` 插入上下文分隔线。
- **macOS 原生服务（Services）**：
  - 在 `resources/info.plist` 注册 `NSServices`（菜单项「发送到 CornerTalk」，接收纯文本）。
  - `AppDelegate` 注册为 `NSApp.servicesProvider`，接收选中文本后填入当前草稿并唤起聚焦聊天气泡，全程零辅助功能权限。

### 5. 聊天界面、输入框、侧栏与设置中心
- **目标文件**：`features/chat/chat_view.swift`、`features/chat/composer_view.swift`、`features/conversations/conversation_sidebar.swift`、`features/settings/settings_view.swift`
- **聊天主界面（`ChatView` / `MessageView`）**：
  - 顶栏新增图钉按钮与会话导出按钮。
  - 欢迎页卡片改为读取 `state.prompts.filter(\.pinnedToWelcome)`，底部提供「管理快捷指令」入口。
  - `MessageView` 新增：可折叠「深度思考」区域（生成中可实时查看，出正文后默认折叠）、用户消息图片缩略图预览（点击放大查看）、上下文分隔线视图、用户/助手悬停操作栏（复制、重新生成、编辑重发、删除本轮）；修复复制按钮 1.5 秒后自动复原状态。
- **输入区域（`ComposerView` / `ComposerEditor`）**：
  - `SendingTextView` 基于 `NSLayoutManager` 动态计算高度，在 `44pt` 至 `160pt` 间自适应增高。
  - 拦截 `paste(_:)` 支持 `Cmd+V` 直接粘贴剪贴板截图/图片，并支持图片拖放与文件选择按钮，输入框上方显示待发缩略图条。
  - 底部工具栏集成：添加图片、一键带入剪贴板（文本按引用块插入，图片加入附件栏）、深度思考切换胶囊（仅当前模型支持时显示）、上下文用量提示与「开启新上下文」分隔线按钮。
  - 输入 `/` 开头时在输入框上方弹出轻量指令浮层，支持上下键与 `Enter`/`Tab` 快速填入模板，`Esc` 优先关闭浮层不误关窗口。
- **会话侧栏（`ConversationSidebar`）**：
  - 搜索框支持标题与消息正文全文搜索（150ms 防抖），命中正文时展示单行摘要。
  - 右键菜单新增「置顶 / 取消置顶」与「导出为 Markdown…」，置顶会话显示图钉角标。
- **设置中心（`SettingsView`）**：
  - 服务商页改为可扩展列表，支持添加/删除自定义服务商、本地服务一键参考（Ollama / LM Studio）及「测试连接」按钮（执行前弹窗提示可能产生小额请求费用）。
  - 模型编辑弹窗新增「支持图片输入（Vision）」开关。
  - 新增第 5 个导航栏「指令」，用于增删改快捷指令、设置是否置顶到欢迎页及恢复默认模板。
  - 左下角版本号改为动态读取 `Info.plist` 中的 `CFBundleShortVersionString`。

## 测试计划

1. **构建与核心脚本验证**：更新 `Makefile` 的 `check` 编译列表（包含新增的 `core/storage/*.swift`），确保 `make build` 与 `make check` 全量通过。
2. **新增自动化测试**（同步补充至 `scripts/check_core.swift` 与 `corner_talk_tests/`）：
   - SQLite 从 `initial_schema` 升级至 `v2_enhancements` 的迁移兼容性及历史数据保留验证。
   - `ChatClient.endpoint` 放行 `http://localhost` / `http://127.0.0.1` / `http://[::1]` 且拒绝公网 `http://`，本地无 Key 请求头与 `thinking` 开关、多模态 `image_url` payload 序列化校验。
   - `ChatClient.testConnection` 通过 `URLProtocol` 验证成功与失败路径。
   - `ContextBuilder` 分隔线截断与 `inspect` 统计、FTS5 + 短词全文搜索、会话置顶排序、快捷指令 CRUD、单轮删除与附件文件清理、Markdown 导出格式校验。
3. **手工验收重点**：图钉置顶与窗口缩放记忆、输入框多行撑开与中文输入法组合态、`Cmd+V` 贴图与 `/` 浮层键盘导航、macOS 右键「服务 -> 发送到 CornerTalk」。

## 假设与边界

- 本地模型默认兼容 OpenAI Chat Completions 接口（如 Ollama `/v1`、LM Studio `/v1`），允许不填 API Key。
- 快捷指令定位为轻量输入前缀模板，不修改全局 System Prompt；欢迎页卡片直接复用标记为 `pinnedToWelcome` 的快捷指令。
- macOS「服务」菜单在 `.app` 打包并安装到 `/Applications` 后由系统自动索引注册（必要时需在系统设置 -> 键盘 -> 键盘快捷键 -> 服务中勾选启用）。
- 全部网络单元测试均使用 `URLProtocol` 模拟，不访问真实服务商、不产生真实费用。