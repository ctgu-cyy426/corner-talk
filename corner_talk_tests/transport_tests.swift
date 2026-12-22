import Foundation
import AppKit
import Testing
@testable import CornerTalk

final class MockChatProtocol: URLProtocol, @unchecked Sendable {
    private let lock = NSLock()
    private var worker: Task<Void, Never>?
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "cornertalk.unit.test" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        let components = request.url?.pathComponents.filter { $0 != "/" } ?? []
        let scenario = components.first ?? ""
        if scenario == "waiting" {
            let task = Task {
                do { try await Task.sleep(for: .seconds(5)); finish(scenario: "success") }
                catch { }
            }
            lock.withLock { worker = task }
        } else { finish(scenario: scenario) }
    }
    private func finish(scenario: String) {
        if scenario == "ping" {
            let response = HTTPURLResponse(url: request.url!, statusCode: 200,
                httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data("{\"choices\":[{\"message\":{\"content\":\"ok\"}}]}".utf8))
            client?.urlProtocolDidFinishLoading(self)
            return
        }
        let status = Int(scenario) ?? 200
        let response = HTTPURLResponse(url: request.url!, statusCode: status,
            httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/event-stream"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        let payload: String
        switch scenario {
        case "eof": payload = "data: {\"choices\":[{\"delta\":{\"content\":\"未完\"}}]}\n\n"
        case "finish": payload = "data: {\"choices\":[{\"delta\":{\"content\":\"已完\"},\"finish_reason\":\"stop\"}]}\n\n"
        default:
            payload = "data: {\"choices\":[{\"delta\":{\"content\":\"你好🌿\"}}]}\r\n\r\n"
                + "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n"
                + "data: {\"choices\":[],\"usage\":{\"total_tokens\":7}}\n\n"
                + "data: [DONE]\n\n"
        }
        for byte in payload.utf8 { client?.urlProtocol(self, didLoad: Data([byte])) }
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() { lock.withLock { worker?.cancel(); worker = nil } }
}

@Suite("URLProtocol 模拟网络，不访问真实 API")
struct TransportTests {
    func client(timeouts: StreamTimeouts = StreamTimeouts()) -> ChatClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MockChatProtocol.self]
        return ChatClient(session: URLSession(configuration: configuration), timeouts: timeouts)
    }
    func request(_ scenario: String) -> URLRequest {
        URLRequest(url: URL(string: "https://cornertalk.unit.test/\(scenario)")!)
    }
    @Test("流式正文、中文分块、终结与用量")
    func success() async throws {
        let client = client()
        defer { client.session.invalidateAndCancel() }
        var events: [ChatEvent] = []
        for try await event in client.stream(request("success")) { events.append(event) }
        #expect(events == [.text("你好🌿"), .finish("stop"), .usage(7), .done])
    }
    @Test("异常 EOF 判失败，有 finish_reason 可正常完成")
    func eof() async throws {
        let client = client()
        defer { client.session.invalidateAndCancel() }
        await #expect(throws: ChatError.self) {
            for try await _ in client.stream(request("eof")) { }
        }
        var text = ""
        for try await event in client.stream(request("finish")) { if case .text(let value) = event { text += value } }
        #expect(text == "已完")
    }
    @Test("HTTP 错误映射", arguments: [401, 403, 429, 503])
    func httpErrors(_ status: Int) async {
        let client = client()
        defer { client.session.invalidateAndCancel() }
        await #expect(throws: ChatError.self) {
            for try await _ in client.stream(request("\(status)")) { }
        }
    }
    @Test("无响应时首字节超时，并取消底层任务")
    func timeout() async {
        let client = client(timeouts: StreamTimeouts(firstByte: 0.1, idle: 1, total: 2))
        defer { client.session.invalidateAndCancel() }
        await #expect(throws: ChatError.self) {
            for try await _ in client.stream(request("waiting")) { }
        }
    }
    @Test("消费者取消不会继续请求")
    func cancellation() async throws {
        let client = client()
        defer { client.session.invalidateAndCancel() }
        let consumer = Task {
            for try await _ in client.stream(request("waiting")) { try Task.checkCancellation() }
            try Task.checkCancellation()
        }
        try await Task.sleep(for: .milliseconds(40))
        consumer.cancel()
        do { try await consumer.value; Issue.record("取消后不应成功完成") }
        catch { #expect(error is CancellationError || (error as? URLError)?.code == .cancelled) }
    }
    @Test("测试连接成功与鉴权失败")
    func connectionTest() async throws {
        let client = client()
        defer { client.session.invalidateAndCancel() }
        let ok = ProviderRecord(id: "ok", kind: .custom, name: "OK", baseURL: "https://cornertalk.unit.test/ping")
        let model = ModelRecord(providerID: "ok", name: "M", modelID: "m", supportsThinking: false)
        let ms = try await client.testConnection(provider: ok, model: model, key: "k")
        #expect(ms >= 1)
        let unauthorized = ProviderRecord(id: "bad", kind: .custom, name: "Bad", baseURL: "https://cornertalk.unit.test/401")
        await #expect(throws: ChatError.self) {
            _ = try await client.testConnection(provider: unauthorized, model: model, key: "k")
        }
    }
    @Test("屏幕偏移、钳制与侧栏展开尺寸")
    func placement() {
        let frame = NSRect(x: -1200, y: 40, width: 1200, height: 760)
        let size = NSSize(width: 48, height: 48)
        #expect(WindowPlacement.iconOrigin(right: 24, bottom: 24, size: size, frame: frame) == NSPoint(x: -72, y: 64))
        #expect(WindowPlacement.clamp(NSPoint(x: 900, y: -500), size: size, to: frame) == NSPoint(x: -48, y: 40))
        let chat = WindowPlacement.chatFrame(iconFrame: NSRect(x: -60, y: 52, width: 48, height: 48),
            visibleFrame: frame, baseSize: NSSize(width: 500, height: 640), sidebarVisible: true)
        #expect(chat.width == 680)
    }
}
