import Foundation
import AppKit

// 不启动应用，不访问真实服务商；可在仅安装 Command Line Tools 时运行。
@main
struct CoreChecks {
    static func require(_ condition: Bool, _ title: String) throws {
        guard condition else { throw CheckFailure(title: title) }
        print("✓ \(title)")
    }

    static func main() async throws {
        let source = ": 心跳\r\ndata: {\"choices\":[{\"delta\":{\"content\":\"你好🌿\"}}]}\r\n\r\ndata: [DONE]\r\n\r\n"
        let bytes = Array(source.utf8)
        for size in 1...16 {
            var parser = SSEParser()
            var events: [String] = []
            for index in stride(from: 0, to: bytes.count, by: size) {
                events += try parser.feed(Data(bytes[index..<min(index + size, bytes.count)]))
            }
            guard events.count == 2, try CompletionChunk.events(from: events[0]) == [.text("你好🌿")],
                  try CompletionChunk.events(from: events[1]) == [.done] else { throw CheckFailure(title: "UTF-8 分块") }
        }
        try require(true, "16 种分块大小下的 UTF-8 / CRLF / 注释 / DONE")
        var parser = SSEParser()
        try require(try parser.feed(Data("data: 一\ndata: 二\n\n".utf8)) == ["一\n二"], "多 data 行合并")
        try require(try CompletionChunk.events(from: "{\"choices\":[],\"usage\":{\"total_tokens\":8}}") == [.usage(8)], "API 用量解析")
        try require(try ChatClient.endpoint("https://ark.cn-beijing.volces.com/api/v3/").path == "/api/v3/chat/completions", "保留方舟 Base URL 路径")
        for url in ["http://example.com", "https://user:secret@example.com", "https://example.com?key=x"] {
            do { _ = try ChatClient.endpoint(url); throw CheckFailure(title: "拒绝不安全地址") }
            catch is ChatError { }
        }
        try require(true, "拒绝 HTTP、URL 内凭据与查询参数")
        let provider = ProviderRecord(id: "doubao", kind: .doubao, name: "豆包", baseURL: "https://example.com/api/v3")
        let model = ModelRecord(providerID: provider.id, name: "测试", modelID: "opened-model")
        let request = try ChatClient.request(provider: provider, model: model, key: "test-placeholder", messages: [])
        let body = try JSONSerialization.jsonObject(with: request.httpBody!) as! [String: Any]
        try require(body["stream_options"] == nil && (body["thinking"] as? [String: String])?["type"] == "disabled", "服务商支持字段与非思考模式")
        var history: [MessageRecord] = []
        for index in 0..<25 {
            history.append(MessageRecord(conversationID: "c", turnID: "\(index)", role: .user, content: "问\(index)", providerID: "p", modelID: "m", actualModel: "m"))
            history.append(MessageRecord(conversationID: "c", turnID: "\(index)", role: .assistant, content: "答\(index)", status: index == 24 ? .failed : .complete, providerID: "p", modelID: "m", actualModel: "m"))
        }
        let context = try ContextBuilder.build(messages: history, input: "当前")
        try require(context.count == 42 && context[1].content == "问4" && !context.contains { $0.content == "答24" }, "20 个完整轮次，排除失败回答")
        let cropped = try ContextBuilder.build(messages: history, input: "当前", maxCharacters: ContextBuilder.system.count + 10)
        try require(cropped.reduce(0) { $0 + $1.content.count } <= ContextBuilder.system.count + 10 && (cropped.count - 2).isMultiple(of: 2), "字符预算按完整轮次裁剪")
        do { _ = try ContextBuilder.build(messages: [], input: String(repeating: "字", count: 24_001)); throw CheckFailure(title: "超限输入") }
        catch is ChatError { }
        try require(true, "超限输入不暗中截断")
        for code in [401, 403, 429, 503, 404] {
            do { try ChatClient.validateStatus(code); throw CheckFailure(title: "HTTP 错误映射") }
            catch is ChatError { }
        }
        try require(true, "HTTP 鉴权、限流与服务端错误映射")
        let path = URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent(".build/check-\(UUID()).sqlite").path
        let store = try ChatStore(path: path)
        let snapshot = try await store.snapshot()
        try require(snapshot.providers.count == 2 && snapshot.models.count == 2, "SQLite 初始迁移与模型预置")
        let conversation = ConversationRecord(modelID: "deepseek-flash")
        let user = MessageRecord(conversationID: conversation.id, turnID: "t", role: .user, content: "你好", providerID: "deepseek", modelID: "deepseek-flash", actualModel: "deepseek-flash")
        var answer = MessageRecord(conversationID: conversation.id, turnID: "t", role: .assistant, content: "部分", status: .generating, providerID: "deepseek", modelID: "deepseek-flash", actualModel: "deepseek-flash")
        try await store.beginTurn(conversation: conversation, user: user, assistant: answer)
        try await store.saveDraft("草稿", for: conversation.id)
        let reopened = try ChatStore(path: path)
        let recovered = try await reopened.messages(for: conversation.id)
        let recoveredSnapshot = try await reopened.snapshot()
        try require(recovered.last?.status == .interrupted && recoveredSnapshot.conversations.first?.draft == "草稿", "重启恢复草稿并标记中断")
        answer.status = .complete; answer.content = "重试成功"
        try await reopened.beginTurn(conversation: conversation, user: nil, assistant: answer)
        try require(try await reopened.messages(for: conversation.id).count == 2, "重试替换原回答，不重复插入用户消息")
        var disabled = snapshot.models.first { $0.id == "deepseek-flash" }!
        disabled.enabled = false; disabled.isDefault = false
        try await reopened.saveModel(disabled)
        try require(try await reopened.messages(for: conversation.id).last?.content == "重试成功", "停用模型保留历史")
        try await reopened.deleteConversation(conversation.id)
        try require(try await reopened.messages(for: conversation.id).isEmpty, "删除会话级联删除消息")
        let frame = NSRect(x: -1200, y: 40, width: 1200, height: 760)
        try require(WindowPlacement.iconOrigin(right: 24, bottom: 24, size: NSSize(width: 48, height: 48), frame: frame) == NSPoint(x: -72, y: 64), "多屏坐标与右下偏移")
        try require(WindowPlacement.clamp(NSPoint(x: 900, y: -500), size: NSSize(width: 48, height: 48), to: frame) == NSPoint(x: -48, y: 40), "窗口 visibleFrame 边界钳制")
        let screen = NSRect(x: -1200, y: -200, width: 1200, height: 900)
        let visible = NSRect(x: -1200, y: -100, width: 1200, height: 776)
        let iconBounds = WindowPlacement.iconBounds(screenFrame: screen, visibleFrame: visible)
        let iconSize = NSSize(width: 48, height: 48)
        try require(iconBounds == NSRect(x: -1200, y: -200, width: 1200, height: 876), "图标忽略底部 Dock 占位，保留菜单栏边界")
        let defaultOrigin = WindowPlacement.iconOrigin(right: WindowPlacement.defaultIconInset,
            bottom: WindowPlacement.defaultIconInset, size: iconSize, frame: iconBounds)
        try require(defaultOrigin == NSPoint(x: -60, y: -188), "图标默认距物理屏幕右下各 12pt")
        let sideDock = NSRect(x: -1200, y: -200, width: 1100, height: 876)
        try require(WindowPlacement.iconBounds(screenFrame: screen, visibleFrame: sideDock) == iconBounds, "侧边 Dock 不改变图标位置")
        let hiddenDock = NSRect(x: -1200, y: -200, width: 1200, height: 876)
        try require(WindowPlacement.iconBounds(screenFrame: screen, visibleFrame: hiddenDock) == iconBounds, "Dock 自动隐藏不改变图标位置")
        try require(WindowPlacement.iconOrigin(right: .nan, bottom: .infinity, size: iconSize, frame: iconBounds) == defaultOrigin, "无效位置偏好回退默认右下角")
        let chatOrigin = WindowPlacement.clamp(NSPoint(x: -420, y: -128), size: NSSize(width: 420, height: 600), to: visible)
        try require(chatOrigin == NSPoint(x: -420, y: -100), "聊天窗口仍避让 Dock，不受图标定位变更影响")
        let start = Date(timeIntervalSince1970: 0)
        let clock = StreamClock(started: start)
        do { try await clock.check(StreamTimeouts(), at: start.addingTimeInterval(31)); throw CheckFailure(title: "首字节超时") }
        catch is ChatError { }
        await clock.received(at: start.addingTimeInterval(20))
        do { try await clock.check(StreamTimeouts(), at: start.addingTimeInterval(81)); throw CheckFailure(title: "空闲超时") }
        catch is ChatError { }
        await clock.received(at: start.addingTimeInterval(599))
        do { try await clock.check(StreamTimeouts(), at: start.addingTimeInterval(601)); throw CheckFailure(title: "总时长超时") }
        catch is ChatError { }
        try require(true, "首字节 / 流空闲 / 总时长超时")
        try themeChecks()
        try await transportChecks()
        print("核心检查全部通过。")
    }

    @MainActor
    static func themeChecks() throws {
        try require(TalkTheme.aurora.appearance == nil
            && TalkTheme.paper.appearance?.name == .aqua
            && TalkTheme.graphite.appearance?.name == .darkAqua, "主题原生外观映射：系统 / 浅色 / 深色")
        // 仅用离屏视图验证继承，不创建窗口或启动应用。
        let parent = NSView()
        let content = NSView()
        parent.addSubview(content)
        for system: NSAppearance.Name in [.aqua, .darkAqua] {
            parent.appearance = NSAppearance(named: system)
            for _ in 0..<3 {
                for theme: TalkTheme in [.graphite, .aurora, .paper, .aurora] {
                    content.appearance = theme.appearance
                    let expected = theme.appearance?.name ?? system
                    guard content.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == expected else {
                        throw CheckFailure(title: "切换主题后恢复系统外观")
                    }
                }
            }
            var background: NSColor?
            content.effectiveAppearance.performAsCurrentDrawingAppearance {
                background = NSColor(TalkTheme.aurora.background).usingColorSpace(.sRGB)
            }
            guard let background,
                  system == .aqua ? background.redComponent > 0.9 : background.redComponent < 0.2 else {
                throw CheckFailure(title: "极光玻璃背景跟随恢复后的系统外观")
            }
            try require(true, system == .aqua ? "反复切回极光玻璃恢复浅色背景" : "极光玻璃仍正确跟随系统深色")
            for theme in TalkTheme.allCases {
                var iconColor: NSColor?
                var iconBackground: NSColor?
                var accent: NSColor?
                content.effectiveAppearance.performAsCurrentDrawingAppearance {
                    iconColor = NSColor(theme.iconAccent).usingColorSpace(.sRGB)
                    iconBackground = NSColor(theme.iconBackground).usingColorSpace(.sRGB)
                    accent = NSColor(theme.accent).usingColorSpace(.sRGB)
                }
                guard let iconColor, let iconBackground, let accent,
                      iconColor.alphaComponent == 1, iconBackground.alphaComponent == 1 else {
                    throw CheckFailure(title: "悬浮图标及底板为不透明实色")
                }
                if theme == .aurora {
                    try require(iconColor.redComponent < accent.redComponent
                        && iconColor.blueComponent - iconColor.redComponent > accent.blueComponent - accent.redComponent,
                        "悬浮图标使用更浓的蓝色，聊天强调色保持不变")
                }
            }
            try require(true, system == .aqua ? "浅色模式下三个主题的悬浮图标均不透明" : "深色模式下三个主题的悬浮图标均不透明")
        }
    }

    static func transportChecks() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [CheckProtocol.self]
        let session = URLSession(configuration: configuration)
        defer { session.invalidateAndCancel() }
        let client = ChatClient(session: session)
        var events: [ChatEvent] = []
        for try await event in client.stream(URLRequest(url: URL(string: "https://cornertalk.unit.test/success")!)) { events.append(event) }
        try require(events == [.text("你好🌿"), .finish("stop"), .usage(7), .done], "URLProtocol 流式请求与 usage 完整链路")
        do {
            for try await _ in client.stream(URLRequest(url: URL(string: "https://cornertalk.unit.test/eof")!)) { }
            throw CheckFailure(title: "异常 EOF")
        } catch is ChatError { }
        try require(true, "异常 EOF 不误判完成")
        for code in [401, 403, 429, 503] {
            do {
                for try await _ in client.stream(URLRequest(url: URL(string: "https://cornertalk.unit.test/\(code)")!)) { }
                throw CheckFailure(title: "HTTP 错误链路")
            } catch is ChatError { }
        }
        try require(true, "URLProtocol HTTP 错误链路")
        let waiting = URLRequest(url: URL(string: "https://cornertalk.unit.test/waiting")!)
        let limited = ChatClient(session: session, timeouts: StreamTimeouts(firstByte: 0.1, idle: 1, total: 2))
        do { for try await _ in limited.stream(waiting) { }; throw CheckFailure(title: "超时取消") }
        catch is ChatError { }
        try require(true, "首字节超时取消底层请求")
        let task = Task { for try await _ in client.stream(waiting) { }; try Task.checkCancellation() }
        try await Task.sleep(for: .milliseconds(40))
        task.cancel()
        do { try await task.value; throw CheckFailure(title: "停止请求") }
        catch is CancellationError { }
        catch let error as URLError where error.code == .cancelled { }
        try require(true, "用户停止取消消费者与底层流")
    }
}

struct CheckFailure: Error { let title: String }

final class CheckProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "cornertalk.unit.test" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        let mode = request.url!.lastPathComponent
        if mode == "waiting" { return }
        let response = HTTPURLResponse(url: request.url!, statusCode: Int(mode) ?? 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/event-stream"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        var text = "data: {\"choices\":[{\"delta\":{\"content\":\"你好🌿\"}}]}\r\n\r\n"
        if mode != "eof" {
            text += "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n"
                + "data: {\"choices\":[],\"usage\":{\"total_tokens\":7}}\n\n"
                + "data: [DONE]\n\n"
        }
        for byte in text.utf8 { client?.urlProtocol(self, didLoad: Data([byte])) }
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() { }
}
