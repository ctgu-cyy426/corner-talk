import Foundation

/// 按字节处理 SSE，避免网络分块切断 UTF-8 字符。
struct SSEParser: Sendable {
    private var line = Data()
    private var dataLines: [String] = []
    private var eventSize = 0
    private var firstLine = true

    mutating func feed(_ bytes: Data) throws -> [String] {
        var events: [String] = []
        for byte in bytes {
            if byte == 10 {
                if line.last == 13 { line.removeLast() }
                guard var text = String(data: line, encoding: .utf8) else { throw ChatError.malformedStream }
                if firstLine {
                    firstLine = false
                    if text.hasPrefix("\u{FEFF}") { text.removeFirst() }
                }
                line.removeAll(keepingCapacity: true)
                if text.isEmpty {
                    if !dataLines.isEmpty { events.append(dataLines.joined(separator: "\n")) }
                    dataLines.removeAll(keepingCapacity: true)
                    eventSize = 0
                } else if text == "data" || text.hasPrefix("data:") {
                    var value = text == "data" ? "" : String(text.dropFirst(5))
                    if value.first == " " { value.removeFirst() }
                    eventSize += value.utf8.count
                    guard eventSize <= 4_194_304 else { throw ChatError.malformedStream }
                    dataLines.append(value)
                }
            } else {
                line.append(byte)
                guard line.count <= 1_048_576 else { throw ChatError.malformedStream }
            }
        }
        return events
    }
}

enum ChatEvent: Sendable, Equatable {
    case text(String), reasoning(String), finish(String), usage(Int), done
}

struct CompletionChunk: Decodable {
    struct Choice: Decodable {
        struct Delta: Decodable {
            var content: String?
            var reasoning_content: String?
            var reasoning: String?
        }
        var delta: Delta?
        var finish_reason: String?
    }
    struct Usage: Decodable { var total_tokens: Int? }
    var choices: [Choice]?
    var usage: Usage?

    static func events(from payload: String) throws -> [ChatEvent] {
        if payload.trimmingCharacters(in: .whitespacesAndNewlines) == "[DONE]" { return [.done] }
        guard let data = payload.data(using: .utf8),
              let chunk = try? JSONDecoder().decode(Self.self, from: data),
              chunk.choices != nil || chunk.usage != nil else { throw ChatError.malformedStream }
        var events: [ChatEvent] = []
        if let choice = chunk.choices?.first {
            if let text = choice.delta?.content, !text.isEmpty { events.append(.text(text)) }
            if let reasoning = choice.delta?.reasoning_content ?? choice.delta?.reasoning, !reasoning.isEmpty {
                events.append(.reasoning(reasoning))
            }
            if let finish = choice.finish_reason { events.append(.finish(finish)) }
        }
        if let tokens = chunk.usage?.total_tokens { events.append(.usage(tokens)) }
        return events
    }
}
