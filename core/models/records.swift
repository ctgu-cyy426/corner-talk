import Foundation
import GRDB

enum ProviderKind: String, Codable, CaseIterable, Sendable {
    case deepSeek, doubao
    var title: String { self == .deepSeek ? "DeepSeek" : "豆包 · 火山方舟" }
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
}

struct ConversationRecord: Codable, FetchableRecord, PersistableRecord, Identifiable, Sendable {
    static let databaseTableName = "conversations"
    var id: String = UUID().uuidString
    var title: String = "新的对话"
    var modelID: String
    var draft: String = ""
    var createdAt: Date = Date()
    var updatedAt: Date = Date()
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

enum MessageRole: String, Codable, Sendable { case user, assistant }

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
}

struct StoreSnapshot: Sendable {
    var conversations: [ConversationRecord]
    var providers: [ProviderRecord]
    var models: [ModelRecord]
}

struct WireMessage: Codable, Equatable, Sendable {
    var role: String
    var content: String
}

enum ContextBuilder {
    static let system = "你是 CornerTalk，一位细心、直接、友好的个人 AI 助手。默认使用中文回答，代码和专有名词保留原文。"

    static func build(messages: [MessageRecord], input: String, maxTurns: Int = 20,
                      maxCharacters: Int = 24_000) throws -> [WireMessage] {
        guard system.count + input.count <= maxCharacters else { throw ChatError.inputTooLong }
        var turns: [[WireMessage]] = []
        for user in messages where user.role == .user {
            guard let assistant = messages.first(where: {
                $0.turnID == user.turnID && $0.role == .assistant && $0.status == .complete
            }) else { continue }
            turns.append([WireMessage(role: "user", content: user.content),
                          WireMessage(role: "assistant", content: assistant.content)])
        }
        turns = Array(turns.suffix(max(0, maxTurns)))
        var count = system.count + input.count + turns.flatMap { $0 }.reduce(0) { $0 + $1.content.count }
        while count > maxCharacters, !turns.isEmpty {
            count -= turns.removeFirst().reduce(0) { $0 + $1.content.count }
        }
        return [WireMessage(role: "system", content: system)] + turns.flatMap { $0 }
            + [WireMessage(role: "user", content: input)]
    }
}

enum ChatError: LocalizedError, Sendable {
    case invalidURL, inputTooLong, unauthorized, forbidden, rateLimited, serverError
    case http(Int), malformedStream, unexpectedEOF, firstByteTimeout, idleTimeout, totalTimeout
    var errorDescription: String? {
        switch self {
        case .invalidURL: "服务地址必须是有效的 HTTPS 地址，且不能包含账号、查询参数或片段。"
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
        }
    }
}
