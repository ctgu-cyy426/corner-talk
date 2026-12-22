import Foundation
import AppKit

struct AttachmentStore: Sendable {
    static let maxAttachmentsPerMessage = 4
    static let maxDimension: CGFloat = 1600
    static let shared = AttachmentStore()

    let directory: URL

    init(directory: URL? = nil) {
        if let directory {
            self.directory = directory
        } else {
            let base = (try? FileManager.default.url(for: .applicationSupportDirectory,
                in: .userDomainMask, appropriateFor: nil, create: true))
                ?? FileManager.default.temporaryDirectory
            self.directory = base.appendingPathComponent("CornerTalk/attachments", isDirectory: true)
        }
    }

    func url(for attachment: MessageAttachment) -> URL {
        directory.appendingPathComponent(attachment.filename)
    }

    func save(image: NSImage) throws -> MessageAttachment {
        guard let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
            throw ChatError.invalidAttachment
        }
        return try save(cgImage: cgImage)
    }

    func save(fileURL: URL) throws -> MessageAttachment {
        guard let image = NSImage(contentsOf: fileURL) else { throw ChatError.invalidAttachment }
        return try save(image: image)
    }

    func save(data: Data) throws -> MessageAttachment {
        guard let image = NSImage(data: data) else { throw ChatError.invalidAttachment }
        return try save(image: image)
    }

    private func save(cgImage: CGImage) throws -> MessageAttachment {
        let resized = resizeIfNeeded(cgImage)
        let hasAlpha = Self.hasTransparency(resized)
        let rep = NSBitmapImageRep(cgImage: resized)
        let encoded: Data?
        let ext: String
        let mime: String
        if hasAlpha {
            encoded = rep.representation(using: .png, properties: [:])
            ext = "png"
            mime = "image/png"
        } else {
            encoded = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.82])
            ext = "jpg"
            mime = "image/jpeg"
        }
        guard let data = encoded else { throw ChatError.invalidAttachment }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let id = UUID().uuidString
        let filename = "\(id).\(ext)"
        try data.write(to: directory.appendingPathComponent(filename), options: .atomic)
        return MessageAttachment(id: id, filename: filename, mimeType: mime,
                                 width: resized.width, height: resized.height)
    }

    func image(for attachment: MessageAttachment) -> NSImage? {
        NSImage(contentsOf: url(for: attachment))
    }

    func dataURI(for attachment: MessageAttachment) -> String? {
        guard let data = try? Data(contentsOf: url(for: attachment)), !data.isEmpty else { return nil }
        return "data:\(attachment.mimeType);base64,\(data.base64EncodedString())"
    }

    func remove(_ attachments: [MessageAttachment]) {
        for item in attachments {
            try? FileManager.default.removeItem(at: url(for: item))
        }
    }

    private func resizeIfNeeded(_ image: CGImage) -> CGImage {
        let width = CGFloat(image.width), height = CGFloat(image.height)
        let longest = max(width, height)
        guard longest > Self.maxDimension, longest > 0 else { return image }
        let scale = Self.maxDimension / longest
        let targetW = max(1, Int((width * scale).rounded()))
        let targetH = max(1, Int((height * scale).rounded()))
        guard let colorSpace = image.colorSpace ?? CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: targetW, height: targetH, bitsPerComponent: 8,
                                      bytesPerRow: 0, space: colorSpace,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return image }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: targetW, height: targetH))
        return context.makeImage() ?? image
    }

    private static func hasTransparency(_ image: CGImage) -> Bool {
        switch image.alphaInfo {
        case .first, .last, .premultipliedFirst, .premultipliedLast, .alphaOnly:
            return true
        default:
            return false
        }
    }
}
