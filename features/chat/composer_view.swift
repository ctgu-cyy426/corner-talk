import SwiftUI
import AppKit

struct ComposerView: View {
    @Bindable var state: AppState
    var body: some View {
        VStack(spacing: 6) {
            ZStack(alignment: .topLeading) {
                if state.draft.isEmpty {
                    Text("把想法留在这里…").font(.system(size: 13 * state.textScale))
                        .foregroundStyle(.tertiary).padding(.leading, 5).padding(.top, 8)
                        .allowsHitTesting(false)
                }
                ComposerEditor(text: Binding(get: { state.draft }, set: { state.setDraft($0) }),
                    focusRequest: state.focusRequest, fontSize: 13 * state.textScale,
                    onSend: { state.send() }, onEscape: { state.onHide?() })
                    .frame(height: 48)
            }
            HStack {
                Text("↵ 发送  ·  ⇧↵ 换行").font(.system(size: 10)).foregroundStyle(.tertiary)
                Spacer()
                if state.isCurrentGenerating {
                    Button { state.stop() } label: {
                        Image(systemName: "stop.fill").font(.system(size: 12))
                            .frame(width: 30, height: 30)
                    }.buttonStyle(.plain).background(state.theme.accent.opacity(0.13), in: RoundedRectangle(cornerRadius: 10))
                        .help("停止回答").accessibilityLabel("停止回答")
                } else {
                    Button { state.send() } label: {
                        Image(systemName: "arrow.up").font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(state.theme.onAccent).frame(width: 30, height: 30)
                    }
                    .buttonStyle(.plain).background(state.theme.accent, in: RoundedRectangle(cornerRadius: 10))
                    .disabled(state.isGenerating || state.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || state.isLoading || state.isSwitchingConversation)
                    .opacity(state.isGenerating || state.draft.isEmpty ? 0.45 : 1)
                    .help("发送消息").accessibilityLabel("发送消息")
                }
            }
        }
        .padding(10)
        .background(state.theme.card, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(state.theme.accent.opacity(0.16)))
        .padding(.horizontal, 18).padding(.bottom, 10)
    }
}

struct ComposerEditor: NSViewRepresentable {
    @Binding var text: String
    var focusRequest: Int
    var fontSize: Double
    var onSend: () -> Void
    var onEscape: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSScrollView()
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        let editor = SendingTextView()
        editor.isRichText = false
        editor.isAutomaticQuoteSubstitutionEnabled = false
        editor.isAutomaticDashSubstitutionEnabled = false
        editor.drawsBackground = false
        editor.textColor = .labelColor
        editor.insertionPointColor = .labelColor
        editor.textContainerInset = NSSize(width: 0, height: 7)
        editor.isVerticallyResizable = true
        editor.isHorizontallyResizable = false
        editor.autoresizingMask = [.width]
        editor.textContainer?.widthTracksTextView = true
        editor.delegate = context.coordinator
        editor.onSend = onSend
        editor.onEscape = onEscape
        scroll.documentView = editor
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        context.coordinator.parent = self
        guard let editor = scroll.documentView as? SendingTextView else { return }
        if editor.string != text { editor.string = text }
        editor.font = NSFont.systemFont(ofSize: fontSize)
        editor.onSend = onSend; editor.onEscape = onEscape
        if context.coordinator.lastFocus != focusRequest {
            context.coordinator.lastFocus = focusRequest
            DispatchQueue.main.async { [weak editor] in
                guard let editor, editor.window?.isVisible == true else { return }
                editor.window?.makeFirstResponder(editor)
            }
        }
    }

    @MainActor final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: ComposerEditor
        var lastFocus = -1
        init(_ parent: ComposerEditor) { self.parent = parent }
        func textDidChange(_ notification: Notification) {
            guard let view = notification.object as? NSTextView else { return }
            parent.text = view.string
        }
    }
}

@MainActor final class SendingTextView: NSTextView {
    var onSend: (() -> Void)?
    var onEscape: (() -> Void)?
    override func keyDown(with event: NSEvent) {
        if event.keyCode == 36 && !event.modifierFlags.contains(.shift) && !hasMarkedText() {
            onSend?()
        } else if event.keyCode == 53 && !hasMarkedText() { onEscape?() }
        else { super.keyDown(with: event) }
    }
}
