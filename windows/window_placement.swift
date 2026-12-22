import Foundation

struct ResizeEdges: OptionSet, Sendable {
    let rawValue: Int
    static let left = ResizeEdges(rawValue: 1 << 0)
    static let right = ResizeEdges(rawValue: 1 << 1)
    static let top = ResizeEdges(rawValue: 1 << 2)
    static let bottom = ResizeEdges(rawValue: 1 << 3)
}

struct WindowPlacement {
    static let defaultIconInset: Double = 12
    static let defaultChatSize = NSSize(width: 460, height: 640)
    static let minBaseChatSize = NSSize(width: 380, height: 440)
    static let sidebarWidth: Double = 180
    static let chatCornerRadius: Double = 22

    /// 图标靠屏幕边缘，忽略 Dock 占位，仅避开顶部菜单栏。
    static func iconBounds(screenFrame: NSRect, visibleFrame: NSRect) -> NSRect {
        let top = max(screenFrame.minY, min(screenFrame.maxY, visibleFrame.maxY))
        return NSRect(x: screenFrame.minX, y: screenFrame.minY,
                      width: screenFrame.width, height: top - screenFrame.minY)
    }

    static func clamp(_ origin: NSPoint, size: NSSize, to frame: NSRect) -> NSPoint {
        NSPoint(x: min(max(origin.x, frame.minX), max(frame.minX, frame.maxX - size.width)),
                y: min(max(origin.y, frame.minY), max(frame.minY, frame.maxY - size.height)))
    }
    static func iconOrigin(right: Double, bottom: Double, size: NSSize, frame: NSRect) -> NSPoint {
        let right = right.isFinite ? max(0, right) : defaultIconInset
        let bottom = bottom.isFinite ? max(0, bottom) : defaultIconInset
        return clamp(NSPoint(x: frame.maxX - size.width - right, y: frame.minY + bottom), size: size, to: frame)
    }

    static func sanitizedChatSize(_ size: NSSize) -> NSSize {
        let w = size.width.isFinite ? max(minBaseChatSize.width, size.width) : defaultChatSize.width
        let h = size.height.isFinite ? max(minBaseChatSize.height, size.height) : defaultChatSize.height
        return NSSize(width: w, height: h)
    }

    static func chatFrame(iconFrame: NSRect, visibleFrame: NSRect, baseSize: NSSize, sidebarVisible: Bool) -> NSRect {
        let clean = sanitizedChatSize(baseSize)
        let expandedWidth = clean.width + sidebarWidth
        let width: Double
        if sidebarVisible && visibleFrame.width >= minBaseChatSize.width + sidebarWidth {
            width = min(expandedWidth, visibleFrame.width)
        } else {
            width = min(clean.width, visibleFrame.width)
        }
        let height = min(clean.height, max(240, visibleFrame.height - 72))
        let size = NSSize(width: width, height: height)
        let desired = NSPoint(x: iconFrame.maxX - width, y: iconFrame.maxY + 12)
        return NSRect(origin: clamp(desired, size: size, to: visibleFrame), size: size)
    }

    /// 命中聊天窗口四条直边与四个圆角弧带，避开内部按钮区域。
    static func resizeEdges(at point: NSPoint, in size: NSSize,
                            cornerRadius: Double = chatCornerRadius,
                            edgeThickness: Double = 7,
                            cornerThickness: Double = 11.5) -> ResizeEdges {
        guard size.width > 0, size.height > 0,
              point.x >= 0, point.x <= size.width,
              point.y >= 0, point.y <= size.height else { return [] }
        let r = min(cornerRadius, size.width / 2, size.height / 2)
        let inner = max(0, r - cornerThickness)
        let inner2 = inner * inner
        let inLeft = point.x <= r
        let inRight = point.x >= size.width - r
        let inBottom = point.y <= r
        let inTop = point.y >= size.height - r
        if (inLeft || inRight) && (inBottom || inTop) {
            let cx = inLeft ? r : size.width - r
            let cy = inBottom ? r : size.height - r
            let dx = point.x - cx, dy = point.y - cy
            guard dx * dx + dy * dy >= inner2 else { return [] }
            var edges: ResizeEdges = []
            edges.insert(inLeft ? .left : .right)
            edges.insert(inBottom ? .bottom : .top)
            return edges
        }
        var edges: ResizeEdges = []
        if point.x <= edgeThickness { edges.insert(.left) }
        else if point.x >= size.width - edgeThickness { edges.insert(.right) }
        if point.y <= edgeThickness { edges.insert(.bottom) }
        else if point.y >= size.height - edgeThickness { edges.insert(.top) }
        return edges
    }

    /// 拖动单边或对角时固定对侧边/角，支持同时改变宽高并限制在屏幕可用区内。
    static func resizedChatFrame(from startFrame: NSRect, delta: NSPoint, edges: ResizeEdges,
                                 minSize: NSSize, maxSize: NSSize, visibleFrame: NSRect) -> NSRect {
        let minW = max(1, minSize.width)
        let minH = max(1, minSize.height)
        let maxW = max(minW, maxSize.width)
        let maxH = max(minH, maxSize.height)

        var minX = startFrame.minX
        var width = startFrame.width
        if edges.contains(.left) {
            let rightX = startFrame.maxX
            let limitW = max(minW, min(maxW, rightX - visibleFrame.minX))
            width = round(min(max(startFrame.width - delta.x, minW), limitW))
            minX = rightX - width
        } else if edges.contains(.right) {
            let limitW = max(minW, min(maxW, visibleFrame.maxX - minX))
            width = round(min(max(startFrame.width + delta.x, minW), limitW))
        }

        var minY = startFrame.minY
        var height = startFrame.height
        if edges.contains(.bottom) {
            let topY = startFrame.maxY
            let limitH = max(minH, min(maxH, topY - visibleFrame.minY))
            height = round(min(max(startFrame.height - delta.y, minH), limitH))
            minY = topY - height
        } else if edges.contains(.top) {
            let limitH = max(minH, min(maxH, visibleFrame.maxY - minY))
            height = round(min(max(startFrame.height + delta.y, minH), limitH))
        }

        return NSRect(x: minX, y: minY, width: width, height: height)
    }
}
