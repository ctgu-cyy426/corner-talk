import Foundation

struct WindowPlacement {
    static let defaultIconInset: Double = 12
    static let defaultChatSize = NSSize(width: 460, height: 640)
    static let minBaseChatSize = NSSize(width: 380, height: 440)
    static let sidebarWidth: Double = 180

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
}
