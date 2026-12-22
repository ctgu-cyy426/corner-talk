import SwiftUI

struct ConversationSidebar: View {
    @Bindable var state: AppState
    @State private var deleting: ConversationRecord?
    @State private var renaming: ConversationRecord?
    @State private var title = ""
    @FocusState private var searchFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("对话手记").font(.system(size: 14, weight: .semibold))
                Spacer()
                QuietIconButton(symbol: "square.and.pencil", help: "新建对话（⌘N）") { Task { await state.newConversation() } }
            }
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundStyle(.tertiary)
                TextField("搜索标题或消息", text: $state.search)
                    .textFieldStyle(.plain)
                    .focused($searchFocused)
                if !state.search.isEmpty {
                    Button { state.search = "" } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary)
                    }.buttonStyle(.plain)
                }
            }.font(.system(size: 11)).padding(9)
                .background(state.theme.card, in: RoundedRectangle(cornerRadius: 9))
            ScrollView {
                LazyVStack(spacing: 5) {
                    ForEach(state.filteredConversations) { conversation in
                        Button { Task { await state.select(conversation.id) } } label: {
                            VStack(alignment: .leading, spacing: 5) {
                                HStack(spacing: 5) {
                                    if state.activeConversationID == conversation.id {
                                        Circle().fill(state.theme.accent).frame(width: 5, height: 5)
                                    }
                                    if conversation.isPinned {
                                        Image(systemName: "pin.fill").font(.system(size: 8))
                                            .foregroundStyle(state.theme.ink)
                                    }
                                    Text(conversation.title).font(.system(size: 12, weight: .medium)).lineLimit(2)
                                }
                                if !state.search.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                                   let snippet = state.searchSnippet(for: conversation.id) {
                                    Text(snippet).font(.system(size: 9.5)).foregroundStyle(.secondary).lineLimit(2)
                                }
                                Text(conversation.updatedAt, style: .date).font(.system(size: 9)).foregroundStyle(.tertiary)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading).padding(10)
                            .background(state.selectedID == conversation.id ? state.theme.accent.opacity(0.11) : .clear,
                                        in: RoundedRectangle(cornerRadius: 10))
                            .contentShape(RoundedRectangle(cornerRadius: 10))
                        }
                        .buttonStyle(.plain)
                        .contextMenu {
                            Button(conversation.isPinned ? "取消置顶" : "置顶对话") {
                                Task { await state.togglePin(conversation.id) }
                            }
                            Button("重命名") { title = conversation.title; renaming = conversation }
                            Divider()
                            Button("导出为 Markdown…") { state.exportMarkdownToFile(conversationID: conversation.id) }
                            Button("复制为 Markdown") { state.copyMarkdown(conversationID: conversation.id) }
                            Divider()
                            Button("删除对话", role: .destructive) { deleting = conversation }
                                .disabled(state.activeConversationID == conversation.id)
                        }
                    }
                }
                if state.filteredConversations.isEmpty {
                    Text(state.search.isEmpty ? "还没有这篇手记" : "没有找到匹配的手记")
                        .font(.system(size: 11)).foregroundStyle(.tertiary).padding(.top, 30)
                }
            }
            Spacer(minLength: 0)
            Label("仅保存在这台 Mac", systemImage: "internaldrive")
                .font(.system(size: 9)).foregroundStyle(.tertiary)
        }
        .padding(14).frame(width: 180).background(state.theme.accent.opacity(0.035))
        .onChange(of: state.searchFocusRequest) { _, _ in searchFocused = true }
        .alert("删除这段对话？", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })) {
            Button("取消", role: .cancel) { deleting = nil }
            Button("删除", role: .destructive) {
                if let id = deleting?.id { Task { await state.delete(id) } }
                deleting = nil
            }
        } message: { Text("对话、消息及其附带图片将永久从本机删除。") }
        .alert("重命名对话", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("标题", text: $title)
            Button("取消", role: .cancel) { renaming = nil }
            Button("保存") {
                if let id = renaming?.id { Task { await state.rename(id, title: title) } }
                renaming = nil
            }
        }
    }
}
