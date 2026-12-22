import Foundation
import GRDB

enum ProviderKind: String, Codable, CaseIterable, Sendable {
    case deepSeek, doubao, custom
    var title: String {
        switch self {
        case .deepSeek: "DeepSeek"
        case .doubao: "豆包 · 火山方舟"
        case .custom: "自定义（OpenAI 兼容）"
        }
    }
    var isBuiltIn: Bool { self != .custom }
}

struct ProviderRecord: Codable, FetchableRecord, PersistableRecord, Identifiable, Sendable {
    static let databaseTableName = "providers"
    var id: String
    var kind: ProviderKind
    var name: String
    var baseURL: String
    var enabled: Bool = true
    var keyReference: String { "provider.\(id)" }
}

struct ModelRecord: Codable, FetchableRecord, PersistableRecord, Identifiable, Hashable, Sendable {
    static let databaseTableName = "models"
    var id: String = UUID().uuidString
    var providerID: String
    var name: String
    var modelID: String
    var enabled: Bool = true
    var isDefault: Bool = false
    var supportsThinking: Bool = true
    var supportsVision: Bool = false
}

struct ConversationRecord: Codable, FetchableRecord, PersistableRecord, Identifiable, Sendable {
    static let databaseTableName = "conversations"
    var id: String = UUID().uuidString
    var title: String = "新的对话"
    var modelID: String
    var draft: String = ""
    var createdAt: Date = Date()
    var updatedAt: Date = Date()
    var isPinned: Bool = false
    var thinkingEnabled: Bool = false
}

enum MessageStatus: String, Codable, Sendable {
    case generating, complete, failed, cancelled, interrupted
    var title: String {
        switch self {
        case .generating: "正在回答"
        case .complete: "已完成"
        case .failed: "回答失败"
        case .cancelled: "已停止"
        case .interrupted: "上次回答中断"
        }
    }
}

enum MessageRole: String, Codable, Sendable { case user, assistant, divider }

struct MessageAttachment: Codable, Equatable, Hashable, Identifiable, Sendable {
    var id: String = UUID().uuidString
    var filename: String
    var mimeType: String
    var width: Int
    var height: Int
}

struct MessageRecord: Codable, FetchableRecord, PersistableRecord, Identifiable, Sendable {
    static let databaseTableName = "messages"
    var id: String = UUID().uuidString
    var conversationID: String
    var turnID: String
    var role: MessageRole
    var content: String = ""
    var reasoning: String = ""
    var status: MessageStatus = .complete
    var providerID: String
    var modelID: String
    var actualModel: String
    var createdAt: Date = Date()
    var error: String?
    var finishReason: String?
    var totalTokens: Int?
    var attachments: [MessageAttachment] = []
}

struct PromptTemplate: Codable, FetchableRecord, PersistableRecord, Identifiable, Equatable, Hashable, Sendable {
    static let databaseTableName = "prompts"
    var id: String = UUID().uuidString
    var title: String
    var subtitle: String = ""
    var slashCommand: String
    var symbol: String = "sparkles"
    var template: String
    var pinnedToWelcome: Bool = false
    var sortOrder: Int = 0

    static let defaults: [PromptTemplate] = [
        PromptTemplate(id: "preset-idea", title: "接住一个灵感", subtitle: "把零散的念头，理成清晰的方向",
                       slashCommand: "idea", symbol: "lightbulb",
                       template: "我有一个想法，想请你帮我一起梳理：", pinnedToWelcome: true, sortOrder: 0),
        PromptTemplate(id: "preset-polish", title: "让表达更清楚", subtitle: "写作、润色，找到恰好的措辞",
                       slashCommand: "polish", symbol: "text.alignleft",
                       template: "请帮我润色下面这段文字，保留我的语气：\n", pinnedToWelcome: true, sortOrder: 1),
        PromptTemplate(id: "preset-debug", title: "拆开一个难题", subtitle: "代码与问题，一步一步来",
                       slashCommand: "debug", symbol: "curlybraces",
                       template: "我遇到了一个问题，请帮我分析可能的原因：\n", pinnedToWelcome: true, sortOrder: 2),
        PromptTemplate(id: "preset-tr", title: "自然翻译", subtitle: "中英互译，表达地道准确",
                       slashCommand: "tr", symbol: "globe",
                       template: "请将以下内容翻译成自然流畅的中文（若已是中文则译为地道英文）：\n", pinnedToWelcome: false, sortOrder: 3)
    ]
}

struct ConversationSearchHit: Sendable, Equatable {
    var conversationID: String
    var snippet: String?
}

struct StoreSnapshot: Sendable {
    var conversations: [ConversationRecord]
    var providers: [ProviderRecord]
    var models: [ModelRecord]
    var prompts: [PromptTemplate]
}

enum WireContentPart: Codable, Equatable, Sendable {
    case text(String)
    case imageURL(String)

    private enum CodingKeys: String, CodingKey { case type, text, image_url }
    private struct ImageURL: Codable, Equatable { let url: String }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .text(let value):
            try container.encode("text", forKey: .type)
            try container.encode(value, forKey: .text)
        case .imageURL(let url):
            try container.encode("image_url", forKey: .type)
            try container.encode(ImageURL(url: url), forKey: .image_url)
        }
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let type = try container.decode(String.self, forKey: .type)
        if type == "image_url" {
            self = .imageURL(try container.decode(ImageURL.self, forKey: .image_url).url)
        } else {
            self = .text(try container.decode(String.self, forKey: .text))
        }
    }
}

enum WireContent: Codable, Equatable, Sendable {
    case text(String)
    case parts([WireContentPart])

    var textValue: String {
        switch self {
        case .text(let value): value
        case .parts(let parts):
            parts.compactMap { if case .text(let value) = $0 { return value }; return nil }.joined(separator: "\n")
        }
    }

    var characterCount: Int { textValue.count }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .text(let value): try container.encode(value)
        case .parts(let parts): try container.encode(parts)
        }
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let text = try? container.decode(String.self) { self = .text(text) }
        else { self = .parts(try container.decode([WireContentPart].self)) }
    }
}

struct WireMessage: Codable, Equatable, Sendable {
    var role: String
    var content: WireContent

    init(role: String, content: String) {
        self.role = role
        self.content = .text(content)
    }

    init(role: String, content: WireContent) {
        self.role = role
        self.content = content
    }

    var textContent: String { content.textValue }
}

struct ContextUsage: Sendable, Equatable {
    var turns: Int
    var maxTurns: Int
    var characters: Int
    var maxCharacters: Int
    var exceedsLimit: Bool
    var ratio: Double { min(1, Double(characters) / Double(max(1, maxCharacters))) }
}

enum ContextBuilder {
    static let system = "你是 CornerTalk，一位细心、直接、友好的个人 AI 助手。默认使用中文回答，代码和专有名词保留原文。"

    static func activeMessages(from messages: [MessageRecord]) -> ArraySlice<MessageRecord> {
        if let lastDivider = messages.lastIndex(where: { $0.role == .divider }) {
            return messages[(lastDivider + 1)...]
        }
        return messages[...]
    }

    private static func makeUserContent(text: String, attachments: [MessageAttachment],
                                        dataURIResolver: ((MessageAttachment) -> String?)?) -> WireContent {
        guard !attachments.isEmpty, let resolver = dataURIResolver else { return .text(text) }
        let uris = attachments.compactMap(resolver)
        guard !uris.isEmpty else { return .text(text) }
        var parts: [WireContentPart] = []
        if !text.isEmpty { parts.append(.text(text)) }
        for uri in uris { parts.append(.imageURL(uri)) }
        return .parts(parts)
    }

    static func inspect(messages: [MessageRecord], draft: String = "", maxTurns: Int = 20,
                        maxCharacters: Int = 24_000) -> ContextUsage {
        let active = activeMessages(from: messages)
        var turns: [(Int)] = []
        for user in active where user.role == .user {
            guard let assistant = active.first(where: {
                $0.turnID == user.turnID && $0.role == .assistant && $0.status == .complete
            }) else { continue }
            turns.append(user.content.count + assistant.content.count)
        }
        turns = Array(turns.suffix(max(0, maxTurns)))
        let base = system.count + draft.count
        var count = base + turns.reduce(0, +)
        while count > maxCharacters, !turns.isEmpty {
            count -= turns.removeFirst()
        }
        return ContextUsage(turns: turns.count, maxTurns: maxTurns, characters: count,
                            maxCharacters: maxCharacters, exceedsLimit: base > maxCharacters)
    }

    static func build(messages: [MessageRecord], input: String, attachments: [MessageAttachment] = [],
                      maxTurns: Int = 20, maxCharacters: Int = 24_000,
                      dataURIResolver: ((MessageAttachment) -> String?)? = nil) throws -> [WireMessage] {
        guard system.count + input.count <= maxCharacters else { throw ChatError.inputTooLong }
        let active = activeMessages(from: messages)
        var turns: [[WireMessage]] = []
        for user in active where user.role == .user {
            guard let assistant = active.first(where: {
                $0.turnID == user.turnID && $0.role == .assistant && $0.status == .complete
            }) else { continue }
            let userContent = makeUserContent(text: user.content, attachments: user.attachments, dataURIResolver: dataURIResolver)
            turns.append([WireMessage(role: "user", content: userContent),
                          WireMessage(role: "assistant", content: assistant.content)])
        }
        turns = Array(turns.suffix(max(0, maxTurns)))
        var count = system.count + input.count + turns.flatMap { $0 }.reduce(0) { $0 + $1.content.characterCount }
        while count > maxCharacters, !turns.isEmpty {
            count -= turns.removeFirst().reduce(0) { $0 + $1.content.characterCount }
        }
        let current = makeUserContent(text: input, attachments: attachments, dataURIResolver: dataURIResolver)
        return [WireMessage(role: "system", content: system)] + turns.flatMap { $0 }
            + [WireMessage(role: "user", content: current)]
    }
}

enum ChatError: LocalizedError, Sendable {
    case invalidURL, inputTooLong, unauthorized, forbidden, rateLimited, serverError
    case http(Int), malformedStream, unexpectedEOF, firstByteTimeout, idleTimeout, totalTimeout
    case visionUnsupported, tooManyAttachments, invalidAttachment
    var errorDescription: String? {
        switch self {
        case .invalidURL: "服务地址必须是有效的 HTTPS 地址（本机 localhost / 127.0.0.1 允许 HTTP），且不能包含账号、查询参数或片段。"
        case .inputTooLong: "当前输入超过 24,000 字符的上下文限制，请缩短内容后重试。"
        case .unauthorized: "API Key 无效或已过期，请在设置中检查。"
        case .forbidden: "账号没有该模型的访问权限，请检查模型开通状态。"
        case .rateLimited: "服务商请求限流或额度不足，请稍后手动重试。"
        case .serverError: "服务商暂时不可用，请稍后手动重试。"
        case .http(let code): "服务商返回 HTTP \(code)，请检查服务地址与模型配置。"
        case .malformedStream: "收到无法解析的流式响应。"
        case .unexpectedEOF: "连接提前结束，回答尚未完成。"
        case .firstByteTimeout: "30 秒内未收到响应，请检查网络后重试。"
        case .idleTimeout: "服务商超过 60 秒未返回内容，回答已中止。"
        case .totalTimeout: "本次回答超过 10 分钟，已中止。"
        case .visionUnsupported: "当前模型未开启图片输入（Vision），请在设置中启用或移除图片。"
        case .tooManyAttachments: "单条消息最多附加 4 张图片。"
        case .invalidAttachment: "无法读取所选图片，请确认文件格式有效。"
        }
    }
}
