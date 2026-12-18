# CornerTalk 实施计划

## 项目定位

- 产品名：CornerTalk，不使用中文别名；建议仓库名：`corner_talk`。
- 定位：藏在桌面一角、随点随聊的个人 AI 助手，仅支持 macOS。
- 当前工作区专用于该项目；源码直接位于项目根目录，不额外创建 `corner_talk/` 包装层，不创建或提交仓库。

## 首版范围

- 右下角悬浮图标、气泡聊天、菜单栏入口、位置记忆、登录自启动、全局快捷键。
- 豆包与 DeepSeek 官方 API；流式回答、停止、失败重试、Markdown 与代码复制。
- 会话新建、重命名、删除、标题搜索；服务商、模型、API Key 与默认模型管理。
- 三套主题：极光玻璃、暖纸奶油、午夜石墨。
- 不做：Windows、浏览器自动化、网页账号登录、云同步、多账号、知识库、联网搜索、工具调用、多模态、自动更新、上架及分发。

## 原生架构与目录

- 最低 macOS 14，开发使用 Xcode 26、Swift 6；SwiftUI 负责界面，AppKit 负责窗口与系统集成。
- 两个独立 `NSPanel`：悬浮图标与聊天气泡。采用 accessory 激活策略，不占 Dock；菜单栏提供打开、设置和退出。
- 网络使用 URLSession + Swift Concurrency；数据库使用 GRDB；Markdown 使用 MarkdownUI。通过 SPM 选择兼容的最新稳定版本，并提交 `Package.resolved` 锁定依赖。
- UI 状态置于 MainActor，网络解析与 SQLite 操作通过独立服务隔离；不引入插件框架或后台服务器。
- 关键目录：`app/`、`windows/`、`features/{chat,conversations,settings}/`、`core/{network,storage,security,models}/`、`design/`、`resources/`、`corner_talk_tests/`、`corner_talk_ui_tests/`。
- 工程为 `corner_talk.xcodeproj`，本计划位于 `.docs/corner_talk.md`。源码与配置文件使用下划线分隔单词，Swift 类型保持 UpperCamelCase。

## 悬浮窗口与视觉

- 图标默认 48×48pt，距物理屏幕右边、下边各 12pt；默认锁定，在设置中解锁后拖动，支持恢复到屏幕右下角。
- 保存屏幕标识及相对物理屏幕右、下边的偏移。首次使用主屏，显示器断开时回退主屏；图标忽略 Dock 占位，仅避开顶部菜单栏；聊天窗口仍按 `visibleFrame` 钳制。旧版基于可用区域的图标偏移不再恢复。
- 不测量 Dock 实时边界，不随 Dock 宽度变化伸缩，不申请辅助功能权限。
- 气泡默认 420×600pt，向图标上方展开；尺寸不超过可用屏幕。会话侧栏展开增加 180pt，空间不足时使用覆盖式侧栏。
- 点击图标或快捷键打开并聚焦输入框；再次点击、Esc、点击外部收起。收起不停止生成，退出应用取消请求；隐藏时保存草稿并避免抢焦点。
- 普通 Spaces 切换时可见；不配置覆盖其他应用原生全屏的行为。Stage Manager 的实际表现纳入手工验收，不承诺跨所有系统模式始终置顶。
- 全局快捷键默认 Option+Space，使用 `RegisterEventHotKey`；注册冲突时禁用并提示，设置支持改键，无需辅助功能权限。
- 默认极光玻璃使用淡蓝色背景与点缀色，不使用绿色；另外两套主题使用相同布局、不同背景与点缀色。外壳使用 NSVisualEffectView／Material，正文保持清晰底色；不依赖新系统独有的玻璃 API。
- 图标悬停、点击与生成状态提供克制动画；适配系统深浅模式、减少动态效果和 VoiceOver。空闲不运行持续装饰动画。

## 会话与模型行为

- 会话按更新时间排序；标题本地取首条用户输入前 20 字，可重命名，不额外调用 AI。删除必须确认，草稿按会话保存。
- 每个会话绑定当前模型，每条消息保留实际服务商、模型与状态。切换模型须选择继续已有上下文或新建会话。
- 全应用最多一个生成任务；生成时禁止变更其模型配置或删除该会话，允许浏览其他会话。
- 状态区分生成中、完成、失败、取消和中断。部分输出定期落库，应用异常退出后标为中断；失败、取消及中断轮次不进入后续上下文。
- 停止取消底层请求；失败重试由用户触发，复用原用户消息并替换最后失败回答，不重复插入消息，不自动重发。
- 默认最多携带最近 20 个完整轮次，合计最多 24000 字符；从最旧完整轮次剔除，保留 system 与当前输入。保留部分本身超限时提示用户修改，不暗中截断；字符上限不宣称是精确 token 预算。
- 模型配置包含显示名、model ID、启用状态与默认标记；服务商配置包含名称、HTTPS base URL 与 Keychain 引用。支持两家服务商地址编辑及手动添加模型，不自动发现模型。
- 被历史记录引用的服务商／模型只能停用，不级联删除历史；API Key 可独立移除。新会话使用默认模型，配置不完整则进入设置。

## 接口、存储与安全

- DeepSeek 默认 base URL：`https://api.deepseek.com`；预置 `deepseek-flash` 为默认候选、`deepseek-v4-pro` 为可选项，使用前确认账号权限。
- 豆包通过火山方舟，base URL：`https://ark.cn-beijing.volces.com/api/v3`；model ID 由用户填写已开通模型，不假设任意示例模型可用。
- 两者先实现文本 Chat Completions。用 URL 组件追加 `chat/completions`，保留方舟的 `/api/v3`；适配器隔离参数与响应差异，只发送服务商支持的字段。
- 首版预置模型使用非思考模式；支持该参数时显式关闭思考。若收到 reasoning 字段，与正文分离保存，按服务商协议处理后续上下文，不开发独立思考面板。
- SSE 按字节缓冲，正确处理跨块 UTF-8、CRLF、注释、多 data 行、`[DONE]`、finish_reason 和可选 usage。UI 每 30—50ms 合并更新；完成依据协议终结信号，异常 EOF 标失败，长度终止标注截断。
- 首字节超时 30 秒，流空闲超时 60 秒，总时长最多 10 分钟；401／403／429／5xx、断网与断流分别提示，无自动重试。token 用量只记录 API 返回值，未返回显示未知，不估算费用。
- SQLite 存于用户 Application Support/CornerTalk，保存会话、消息、服务商及模型并提供迁移；聊天记录为本地明文，界面明确说明。
- API Key 仅存 macOS Keychain，不进入 SQLite、UserDefaults、日志或仓库；日志不记录消息正文。UserDefaults 只保存窗口、主题等非敏感偏好。
- 首次调用及服务地址改变后告知上下文会发送给服务商；说明 API 额度与网页版会员独立。测试连接须提示会产生一次小额 API 请求，再由用户点击执行。
- 不自动加载 Markdown 远程图片，外部链接交给系统浏览器打开。

## 系统集成与开发阶段

1. **原生外壳可用**：工程、双面板、菜单栏、位置恢复、快捷键与三主题完成；验证展开、收起、键盘焦点及屏幕边界。
2. **本地管理闭环**：SQLite 迁移、Keychain、会话／草稿／模型管理完成；重启恢复数据，停用配置不丢历史。
3. **双模型聊天闭环**：接入两家 API，完成流式、停止、重试、上下文裁剪及错误展示；不重复请求，不串会话。
4. **个人安装验收**：稳定 bundle identifier 使用 `local.cornertalk.CornerTalk`，由用户将签名构建安装到 `/Applications/CornerTalk.app`。设置通过 `SMAppService.mainApp` 开关登录项，读取实际注册状态；需要批准时引导系统设置，不虚报开启成功。

- 个人本机编译不要求付费开发者会员；不承诺未签名、任意路径的应用能可靠自启动。

## 测试与完成标准

- 单元测试：URLProtocol 模拟分块 SSE、UTF-8、usage、异常 EOF、错误码、超时与取消；使用临时 SQLite 测迁移、裁剪、重试、状态恢复及历史引用；Keychain 测试使用独立命名空间。
- UI／手工验收：首次配置、两家模型发送、Markdown／代码复制、停止重试、切换会话与模型、退出重开、主题与大字、快捷键冲突。
- 系统验收：单屏／多屏、分辨率变化、拔屏、Dock 自动隐藏、Spaces、全屏、Stage Manager、登录启动与关闭登录项。macOS 14／26 分别记录验证结果，缺少设备时明确标记未验证。
- 使用真实 API 前由用户提供密钥并确认测试费用；模拟测试不访问真实服务商。无密钥进入 Git，无后台自动重试，无自动创建付费请求。
- 首版完成标准：固定图标稳定可用，气泡原生且不误抢焦点，双服务商可聊，历史与配置重启后保留，登录项状态可解释，已知兼容性边界有记录。

## 官方参考

- [DeepSeek API](https://api-docs.deepseek.com/)
- [火山方舟 OpenAI 兼容接口](https://docs.volcengine.com/docs/ark/compatible-with-openai-sdk)
- [SMAppService](https://developer.apple.com/documentation/servicemanagement/smappservice)

模型名称与权限会变化，实施时重新核对官方文档；模型 ID 在设置中可编辑，不依赖写死的旧型号。
