import SwiftUI
import MarkdownUI
import AppKit

struct ChatView: View {
    @Bindable var state: AppState
    @State private var pendingModel: ModelRecord?
    @State private var bottomVisible = true
    var body: some View {
        GeometryReader { geometry in
            HStack(spacing: 0) {
                if state.sidebarVisible && geometry.size.width > 500 {
                    ConversationSidebar(state: state)
                    Divider().opacity(0.5)
                }
                VStack(spacing: 0) {
                    header
                    modelBar
                    if state.isLoading || state.isSwitchingConversation {
                        Spacer(); ProgressView().controlSize(.small); Spacer()
                    } else if state.messages.isEmpty {
                        ScrollView { welcome.padding(.top, 28).padding(.bottom, 20) }
                    } else { transcript }
                    if let notice = state.notice {
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: "info.circle")
                            Text(notice).frame(maxWidth: .infinity, alignment: .leading)
                            Button { state.notice = nil } label: { Image(systemName: "xmark") }.buttonStyle(.plain)
                        }
                        .font(.system(size: 11)).foregroundStyle(.secondary).padding(10)
                        .background(state.theme.accent.opacity(0.07), in: RoundedRectangle(cornerRadius: 10))
                        .padding(.horizontal, 18).padding(.bottom, 8)
                    }
                    ComposerView(state: state)
                    HStack(spacing: 5) {
                        Circle().fill(state.theme.accent.opacity(0.65)).frame(width: 4, height: 4)
                        Text(state.isGenerating ? "\(state.isCurrentGenerating ? "当前对话" : "另一段对话")正在回答 · 收起后仍会继续" : "你的桌面一角，随时有回应")
                    }.font(.system(size: 9)).foregroundStyle(.tertiary).padding(.bottom, 13)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .overlay(alignment: .leading) {
                if state.sidebarVisible && geometry.size.width <= 500 {
                    HStack(spacing: 0) {
                        ConversationSidebar(state: state).background(state.theme.background)
                        Color.black.opacity(0.12).onTapGesture { state.sidebarVisible = false }
                    }
                }
            }
        }
        .background {
            ZStack(alignment: .topTrailing) {
                VisualEffect()
                state.theme.background
                Circle().fill(state.theme.accent.opacity(0.07)).frame(width: 220, height: 220)
                    .blur(radius: 45).offset(x: 80, y: -110)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 22))
        .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(.white.opacity(0.18)))
        .tint(state.theme.ink)
        .alert("切换到\(pendingModel?.name ?? "新模型")", isPresented: Binding(get: { pendingModel != nil }, set: { if !$0 { pendingModel = nil } })) {
            Button("继续已有上下文") { switchPending(newSession: false) }
            Button("新建对话") { switchPending(newSession: true) }
            Button("取消", role: .cancel) { pendingModel = nil }
        } message: { Text("继续会把最近的完整对话发送给新的模型；新建不会携带已有消息。") }
    }

    private var header: some View {
        HStack(spacing: 10) {
            CornerMark(color: state.theme.accent, size: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text("CornerTalk").font(.system(size: 14, weight: .semibold, design: .rounded))
                Text("DESKTOP COMPANION").font(.system(size: 7, weight: .medium, design: .monospaced)).foregroundStyle(.tertiary)
            }
            Spacer()
            QuietIconButton(symbol: "sidebar.left", help: "会话手记") { state.sidebarVisible.toggle() }
            QuietIconButton(symbol: "plus", help: "新建对话") { Task { await state.newConversation() } }
            QuietIconButton(symbol: "slider.horizontal.3", help: "设置") { state.onOpenSettings?() }
            QuietIconButton(symbol: "minus", help: "收起") { state.onHide?() }
        }.padding(.horizontal, 20).padding(.top, 18).padding(.bottom, 14)
    }

    private var modelBar: some View {
        HStack {
            Menu {
                ForEach(state.enabledModels) { model in
                    Button {
                        if model.id != state.selectedModel?.id {
                            if state.messages.isEmpty { Task { await state.switchModel(model.id, newSession: false) } }
                            else { pendingModel = model }
                        }
                    } label: {
                        Text(model.name + (model.id == state.selectedModel?.id ? "  ✓" : ""))
                    }
                }
                Divider()
                Button("管理模型…") { state.onOpenSettings?() }
            } label: {
                HStack(spacing: 6) {
                    Circle().fill(state.theme.accent).frame(width: 5, height: 5)
                    Text(state.selectedModel?.name ?? "选择模型").font(.system(size: 11, weight: .medium))
                    Image(systemName: "chevron.down").font(.system(size: 8))
                }
            }.menuStyle(.borderlessButton).fixedSize().disabled(state.isCurrentGenerating)
            Spacer()
            Text(state.messages.isEmpty ? "一段新的开始" : state.selectedConversation?.title ?? "")
                .font(.system(size: 10)).foregroundStyle(.tertiary).lineLimit(1)
        }
        .padding(.horizontal, 20).padding(.vertical, 9)
        .background(state.theme.accent.opacity(0.035))
    }

    private var welcome: some View {
        VStack(alignment: .leading, spacing: 20) {
            Text("A LITTLE SPACE FOR BIG IDEAS")
                .font(.system(size: 8, weight: .medium, design: .monospaced)).tracking(1.2).foregroundStyle(state.theme.ink)
            Text("让想法，\n有个落脚的地方。")
                .font(.system(size: 29 * min(state.textScale, 1.15)))
                .lineSpacing(5).foregroundStyle(.primary)
            Text("整理思绪，解开难题，或者只是聊聊。\n我在这里，陪你把下一步想清楚。")
                .font(.system(size: 12 * state.textScale)).lineSpacing(5).foregroundStyle(.secondary)
            VStack(spacing: 8) {
                suggestion("lightbulb", title: "接住一个灵感", subtitle: "把零散的念头，理成清晰的方向", prompt: "我有一个想法，想请你帮我一起梳理：")
                suggestion("text.alignleft", title: "让表达更清楚", subtitle: "写作、润色，找到恰好的措辞", prompt: "请帮我润色下面这段文字，保留我的语气：\n")
                suggestion("curlybraces", title: "拆开一个难题", subtitle: "代码与问题，一步一步来", prompt: "我遇到了一个问题，请帮我分析可能的原因：\n")
            }.padding(.top, 2)
            if state.providers.isEmpty || state.selectedModel == nil {
                Button("先配置你的模型 →") { state.onOpenSettings?() }.buttonStyle(.plain).font(.system(size: 11))
            }
        }.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 26)
    }

    private func suggestion(_ symbol: String, title: String, subtitle: String, prompt: String) -> some View {
        Button { state.setDraft(prompt); state.focusRequest += 1 } label: {
            HStack(spacing: 12) {
                Image(systemName: symbol).font(.system(size: 14)).foregroundStyle(state.theme.ink)
                    .frame(width: 32, height: 32).background(state.theme.accent.opacity(0.07), in: RoundedRectangle(cornerRadius: 10))
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.system(size: 12, weight: .medium))
                    Text(subtitle).font(.system(size: 10)).foregroundStyle(.tertiary)
                }
                Spacer()
                Image(systemName: "arrow.up.left").font(.system(size: 9)).foregroundStyle(.tertiary)
            }.padding(11).background(state.theme.card.opacity(0.7), in: RoundedRectangle(cornerRadius: 13))
                .overlay(RoundedRectangle(cornerRadius: 13).strokeBorder(state.theme.accent.opacity(0.06)))
        }.buttonStyle(.plain)
    }

    private var transcript: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 22) {
                    ForEach(state.messages) { message in
                        MessageView(message: message, state: state).id(message.id)
                    }
                    Color.clear.frame(height: 1).id("bottom")
                        .onAppear { bottomVisible = true }.onDisappear { bottomVisible = false }
                }.padding(20)
            }
            .onChange(of: state.messages.count) { _, _ in proxy.scrollTo("bottom", anchor: .bottom) }
            .onChange(of: state.messages.last?.content) { _, _ in if bottomVisible { proxy.scrollTo("bottom", anchor: .bottom) } }
            .onChange(of: state.selectedID) { _, _ in proxy.scrollTo("bottom", anchor: .bottom) }
            .onAppear { proxy.scrollTo("bottom", anchor: .bottom) }
        }
    }

    private func switchPending(newSession: Bool) {
        guard let id = pendingModel?.id else { return }
        pendingModel = nil
        Task { await state.switchModel(id, newSession: newSession) }
    }
}

struct MessageView: View {
    let message: MessageRecord
    var state: AppState
    @State private var copied = false
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                if message.role == .assistant { CornerMark(color: state.theme.accent, size: 18) }
                Text(message.role == .user ? "你" : "CornerTalk")
                    .font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary)
                Spacer()
                if message.role == .assistant {
                    Text(message.actualModel).font(.system(size: 8, design: .monospaced)).foregroundStyle(.tertiary).lineLimit(1)
                }
            }
            if message.role == .user {
                Text(message.content).font(.system(size: 13 * state.textScale)).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(12)
                    .background(state.theme.accent.opacity(0.075), in: RoundedRectangle(cornerRadius: 13))
            } else if message.content.isEmpty && message.status == .generating {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.mini)
                    Text("正在想一想…").font(.system(size: 12)).foregroundStyle(.tertiary)
                }
            } else if !message.content.isEmpty {
                Markdown(message.content)
                    .markdownImageProvider(.asset)
                    .markdownTextStyle { FontSize(13 * state.textScale) }
                    .textSelection(.enabled)
                    .markdownBlockStyle(\.codeBlock) { configuration in
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text(configuration.language ?? "代码").font(.system(size: 9, design: .monospaced)).foregroundStyle(.secondary)
                                Spacer()
                                Button("复制代码") { copy(configuration.content) }.buttonStyle(.plain).font(.system(size: 10))
                            }
                            ScrollView(.horizontal) { configuration.label.fixedSize(horizontal: true, vertical: false) }
                        }.padding(12).background(state.theme.card, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .environment(\.openURL, OpenURLAction { url in
                        guard ["https", "http", "mailto"].contains(url.scheme?.lowercased() ?? "") else { return .discarded }
                        NSWorkspace.shared.open(url); return .handled
                    })
            }
            if message.role == .assistant {
                HStack(spacing: 10) {
                    if message.status == .generating {
                        Text("正在回答…").foregroundStyle(state.theme.ink)
                    } else {
                        Button(copied ? "已复制" : "复制回答") { copy(message.content); copied = true }
                            .buttonStyle(.plain).disabled(message.content.isEmpty)
                        if message.status != .complete {
                            Text(message.status.title).foregroundStyle(.secondary)
                            if message.id == state.messages.last?.id {
                                Button("重试") { state.send(retrying: message) }.buttonStyle(.plain).disabled(state.isGenerating)
                            }
                        } else {
                            Text(message.totalTokens.map { "\($0) tokens" } ?? "用量未知").foregroundStyle(.tertiary)
                        }
                    }
                    Spacer()
                }.font(.system(size: 9)).foregroundStyle(state.theme.ink)
                if let error = message.error { Text(error).font(.system(size: 11)).foregroundStyle(.secondary) }
                if message.finishReason == "length" {
                    Text("已达到服务商输出上限，回答被截断。").font(.system(size: 10)).foregroundStyle(.secondary)
                }
            }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
    private func copy(_ value: String) { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(value, forType: .string) }
}
