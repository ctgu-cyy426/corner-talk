import SwiftUI
import AppKit

enum TalkTheme: String, CaseIterable, Identifiable {
    case aurora, paper, graphite
    var id: String { rawValue }
    var title: String {
        switch self { case .aurora: "极光玻璃"; case .paper: "暖纸奶油"; case .graphite: "午夜石墨" }
    }
    var subtitle: String {
        switch self { case .aurora: "一点清透，一点灵感"; case .paper: "像翻开一本随手笔记"; case .graphite: "留一盏安静的夜灯" }
    }
    var accent: Color {
        switch self {
        case .aurora: Color(red: 0.55, green: 0.75, blue: 0.95)
        case .paper: Color(red: 0.69, green: 0.34, blue: 0.22)
        case .graphite: Color(red: 0.46, green: 0.79, blue: 0.72)
        }
    }
    /// 悬浮入口使用饱和实色，不影响聊天界面的柔和强调色。
    var iconAccent: Color {
        switch self {
        case .aurora: Color(red: 0.16, green: 0.46, blue: 0.90)
        case .paper: accent
        case .graphite: Color(red: 0.20, green: 0.65, blue: 0.54)
        }
    }
    var iconBackground: Color {
        self == .aurora ? Self.adaptiveBlue(
            light: NSColor(calibratedRed: 0.96, green: 0.98, blue: 1, alpha: 1),
            dark: NSColor(calibratedRed: 0.13, green: 0.18, blue: 0.24, alpha: 1)) : card
    }
    var onAccent: Color {
        self == .aurora ? Color(red: 0.12, green: 0.28, blue: 0.45) : .white
    }
    var ink: Color {
        self == .aurora ? Self.adaptiveBlue(
            light: NSColor(calibratedRed: 0.18, green: 0.40, blue: 0.65, alpha: 1),
            dark: NSColor(calibratedRed: 0.64, green: 0.82, blue: 1, alpha: 1)) : accent
    }
    var background: Color {
        switch self {
        case .aurora: Self.adaptiveBlue(
            light: NSColor(calibratedRed: 0.94, green: 0.97, blue: 1, alpha: 0.94),
            dark: NSColor(calibratedRed: 0.10, green: 0.15, blue: 0.22, alpha: 0.94))
        case .paper: Color(red: 0.98, green: 0.96, blue: 0.91)
        case .graphite: Color(red: 0.10, green: 0.12, blue: 0.14)
        }
    }
    var card: Color {
        switch self {
        case .aurora: Self.adaptiveBlue(
            light: NSColor(calibratedRed: 0.98, green: 0.99, blue: 1, alpha: 0.85),
            dark: NSColor(calibratedRed: 0.14, green: 0.20, blue: 0.28, alpha: 0.85))
        case .paper: Color(red: 1, green: 0.99, blue: 0.96)
        case .graphite: Color(red: 0.15, green: 0.17, blue: 0.19)
        }
    }
    /// 由原生窗口统一控制外观；nil 明确移除覆盖，恢复跟随系统。
    var appearance: NSAppearance? {
        switch self {
        case .aurora: nil
        case .paper: NSAppearance(named: .aqua)
        case .graphite: NSAppearance(named: .darkAqua)
        }
    }

    private static func adaptiveBlue(light: NSColor, dark: NSColor) -> Color {
        Color(nsColor: NSColor(name: nil) { appearance in
            appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
        })
    }
}

struct VisualEffect: NSViewRepresentable {
    func makeNSView(context: Context) -> NSVisualEffectView {
        let view = NSVisualEffectView()
        view.material = .hudWindow
        view.blendingMode = .behindWindow
        view.state = .active
        return view
    }
    func updateNSView(_ view: NSVisualEffectView, context: Context) { }
}

struct CornerMark: View {
    var color: Color
    var size: CGFloat = 30
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.31).fill(color)
            HStack(alignment: .top, spacing: size * 0.09) {
                Capsule().frame(width: size * 0.13, height: size * 0.29)
                Capsule().frame(width: size * 0.13, height: size * 0.22).offset(y: size * 0.07)
            }
            .foregroundStyle(.white).rotationEffect(.degrees(14))
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

struct QuietIconButton: View {
    let symbol: String
    let help: String
    var action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 13, weight: .medium))
                .foregroundStyle(.secondary).frame(width: 28, height: 28)
                .contentShape(RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain).help(help).accessibilityLabel(help)
    }
}
