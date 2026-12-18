import Foundation

struct WindowPlacement {
    static let defaultIconInset: Double = 12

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
}
