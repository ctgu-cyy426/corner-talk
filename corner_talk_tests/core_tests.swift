import Foundation
import Testing
@testable import CornerTalk

@Suite("核心协议与本地存储")
struct CoreTests {
    @Test("UTF-8 任意分块与 CRLF")
    func byteChunks() throws {
        let stream = "\u{FEFF}: keepalive\r\ndata: {\"choices\":[{\"delta\":{\"content\":\"你好🌿\"}}]}\r\n\r\ndata: [DONE]\r\n\r\n"
        for size in 1...12 {
            var parser = SSEParser()
            var events: [String] = []
            let bytes = Array(stream.utf8)
            for offset in stride(from: 0, to: bytes.count, by: size) {
                events += try parser.feed(Data(bytes[offset..<min(offset + size, bytes.count)]))
            }
            #expect(events.count == 2)
            #expect(try CompletionChunk.events(from: events[0]) == [.text("你好🌿")])
            #expect(try CompletionChunk.events(from: events[1]) == [.done])
        }
    }

    @Test("多 data 行、注释、usage 与 finish_reason")
    func multiLine() throws {
        var parser = SSEParser()
        let events = try parser.feed(Data("event: message\n: comment\ndata: first\ndata: second\n\ndata:\n\n".utf8))
        #expect(events == ["first\nsecond", ""])
        let payload = "{\"choices\":[{\"delta\":{\"reasoning_content\":\"思考\"},\"finish_reason\":\"length\"}],\"usage\":{\"total_tokens\":42}}"
        #expect(try CompletionChunk.events(from: payload) == [.reasoning("思考"), .finish("length"), .usage(42)])
        #expect(throws: ChatError.self) { try CompletionChunk.events(from: "{\"error\":{}}") }
    }

    @Test("HTTPS 地址保留方舟路径并拒绝敏感 URL")
    func endpoints() throws {
        #expect(try ChatClient.endpoint("https://ark.cn-beijing.volces.com/api/v3/").absoluteString
                == "https://ark.cn-beijing.volces.com/api/v3/chat/completions")
        #expect(try ChatClient.endpoint("https://api.deepseek.com").path == "/chat/completions")
        for url in ["http://example.com", "https://user:secret@example.com", "https://example.com?key=x", "https://example.com/#fragment"] {
            #expect(throws: ChatError.self) { try ChatClient.endpoint(url) }
        }
    }

    @Test("只发送支持的字段，显式关闭思考")
    func requestBody() throws {
        let provider = ProviderRecord(id: "doubao", kind: .doubao, name: "豆包", baseURL: "https://example.com/api/v3")
        let model = ModelRecord(providerID: provider.id, name: "测试", modelID: "user-model")
        let request = try ChatClient.request(provider: provider, model: model, key: "unit-test-placeholder", messages: [])
        let body = try #require(JSONSerialization.jsonObject(with: #require(request.httpBody)) as? [String: Any])
        #expect(body["stream_options"] == nil)
        #expect((body["thinking"] as? [String: String])?["type"] == "disabled")
        #expect(body["model"] as? String == "user-model")
    }

    @Test("错误状态不自动重试")
    func statusCodes() throws {
        try ChatClient.validateStatus(200)
        for code in [401, 403, 429, 500, 503, 404, 302] {
            #expect(throws: ChatError.self) { try ChatClient.validateStatus(code) }
        }
    }

    @Test("上下文按完整轮次裁剪，失败和停止不进入上下文")
    func context() throws {
        var history: [MessageRecord] = []
        for index in 0..<25 {
            let turn = "\(index)"
            history.append(MessageRecord(conversationID: "c", turnID: turn, role: .user, content: "问\(index)",
                providerID: "p", modelID: "m", actualModel: "model"))
            history.append(MessageRecord(conversationID: "c", turnID: turn, role: .assistant, content: "答\(index)",
                status: index == 24 ? .failed : .complete, providerID: "p", modelID: "m", actualModel: "model"))
        }
        let context = try ContextBuilder.build(messages: history, input: "当前")
        #expect(context.count == 42)
        #expect(context[1].content == "问4")
        #expect(context.last?.content == "当前")
        #expect(!context.contains { $0.content == "答24" })
        let small = try ContextBuilder.build(messages: history, input: "当前", maxCharacters: ContextBuilder.system.count + 10)
        #expect(small.reduce(0) { $0 + $1.content.count } <= ContextBuilder.system.count + 10)
        #expect((small.count - 2).isMultiple(of: 2))
        #expect(throws: ChatError.self) {
            try ContextBuilder.build(messages: [], input: String(repeating: "字", count: 24_001))
        }
    }

    @Test("数据库迁移、草稿、重试替换、停用保留历史及重启恢复")
    func persistence() async throws {
        let path = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            .appendingPathComponent(".build/cornertalk-\(UUID()).sqlite").path
        let store = try ChatStore(path: path)
        let initial = try await store.snapshot()
        #expect(initial.providers.count == 2)
        #expect(initial.models.count == 2)
        let conversation = ConversationRecord(modelID: "deepseek-flash")
        let user = MessageRecord(conversationID: conversation.id, turnID: "turn", role: .user,
            content: "你好", providerID: "deepseek", modelID: "deepseek-flash", actualModel: "deepseek-flash")
        var answer = MessageRecord(conversationID: conversation.id, turnID: "turn", role: .assistant,
            content: "部分回答", status: .generating, providerID: "deepseek", modelID: "deepseek-flash", actualModel: "deepseek-flash")
        try await store.beginTurn(conversation: conversation, user: user, assistant: answer)
        try await store.saveDraft("我的草稿", for: conversation.id)
        let reopened = try ChatStore(path: path)
        let recovered = try await reopened.messages(for: conversation.id)
        #expect(recovered.last?.status == .interrupted)
        #expect(try await reopened.snapshot().conversations.first?.draft == "我的草稿")
        answer.status = .complete
        answer.content = "重试成功"
        try await reopened.beginTurn(conversation: conversation, user: nil, assistant: answer)
        #expect(try await reopened.messages(for: conversation.id).count == 2)
        var model = try #require(initial.models.first { $0.id == "deepseek-flash" })
        model.enabled = false; model.isDefault = false
        try await reopened.saveModel(model)
        #expect(try await reopened.messages(for: conversation.id).last?.content == "重试成功")
        try await reopened.deleteConversation(conversation.id)
        #expect(try await reopened.messages(for: conversation.id).isEmpty)
    }

    @Test("首字节、流空闲与总时长分别限制")
    func timeouts() async throws {
        let start = Date(timeIntervalSince1970: 0)
        let clock = StreamClock(started: start)
        let limits = StreamTimeouts()
        try await clock.check(limits, at: start.addingTimeInterval(29))
        await #expect(throws: ChatError.self) { try await clock.check(limits, at: start.addingTimeInterval(31)) }
        await clock.received(at: start.addingTimeInterval(20))
        try await clock.check(limits, at: start.addingTimeInterval(79))
        await #expect(throws: ChatError.self) { try await clock.check(limits, at: start.addingTimeInterval(81)) }
        await clock.received(at: start.addingTimeInterval(599))
        await #expect(throws: ChatError.self) { try await clock.check(limits, at: start.addingTimeInterval(601)) }
    }
}
