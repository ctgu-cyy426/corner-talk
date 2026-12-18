import AppKit
import Observation

@MainActor @Observable
final class AppState {
    var conversations: [ConversationRecord] = []
    var providers: [ProviderRecord] = []
    var models: [ModelRecord] = []
    var messages: [MessageRecord] = []
    var selectedID: String?
    var draft = ""
    var search = ""
    var sidebarVisible = false
    var isLoading = true
    var isSwitchingConversation = false
    var activeConversationID: String?
    var notice: String?
    var focusRequest = 0
    var theme: TalkTheme = TalkTheme(rawValue: UserDefaults.standard.string(forKey: "theme") ?? "") ?? .aurora {
        didSet {
            UserDefaults.standard.set(theme.rawValue, forKey: "theme")
            onThemeChange?()
        }
    }
    var iconLocked = UserDefaults.standard.object(forKey: "iconLocked") as? Bool ?? true {
        didSet { UserDefaults.standard.set(iconLocked, forKey: "iconLocked") }
    }
    var textScale = UserDefaults.standard.object(forKey: "textScale") as? Double ?? 1 {
        didSet { UserDefaults.standard.set(textScale, forKey: "textScale") }
    }
    var shortcutKey = UserDefaults.standard.object(forKey: "shortcutKey") as? Int ?? 49 {
        didSet { UserDefaults.standard.set(shortcutKey, forKey: "shortcutKey"); onShortcutChange?() }
    }
    var shortcutModifiers = UserDefaults.standard.object(forKey: "shortcutModifiers") as? Int ?? 2048 {
        didSet { UserDefaults.standard.set(shortcutModifiers, forKey: "shortcutModifiers"); onShortcutChange?() }
    }
    var shortcutError: String?
    var onOpenSettings: (() -> Void)?
    var onResetIconPosition: (() -> Void)?
    var onHide: (() -> Void)?
    var onShortcutChange: (() -> Void)?
    var onThemeChange: (() -> Void)?
    @ObservationIgnored private let client = ChatClient()
    @ObservationIgnored private var store: ChatStore?
    @ObservationIgnored private var generation: Task<Void, Never>?
    @ObservationIgnored private var draftTask: Task<Void, Never>?
    @ObservationIgnored private var liveMessage: MessageRecord?
    @ObservationIgnored private var selectionVersion = 0

    var selectedConversation: ConversationRecord? { conversations.first { $0.id == selectedID } }
    var selectedModel: ModelRecord? { models.first { $0.id == selectedConversation?.modelID } }
    var enabledModels: [ModelRecord] {
        models.filter { model in model.enabled && providers.contains { $0.id == model.providerID && $0.enabled } }
    }
    var filteredConversations: [ConversationRecord] {
        search.isEmpty ? conversations : conversations.filter { $0.title.localizedCaseInsensitiveContains(search) }
    }
    var isGenerating: Bool { activeConversationID != nil }
    var isCurrentGenerating: Bool { activeConversationID == selectedID && activeConversationID != nil }

    func load() async {
        do {
            let store = try await Task.detached { try ChatStore() }.value
            self.store = store
            try await reload()
            if let first = conversations.first { await select(first.id) }
            else { await newConversation() }
        } catch { notice = "无法打开本地数据：\(error.localizedDescription)" }
        isLoading = false
    }

    func reload() async throws {
        guard let store else { return }
        let snapshot = try await store.snapshot()
        conversations = snapshot.conversations
        providers = snapshot.providers
        models = snapshot.models
    }

    func select(_ id: String) async {
        guard let store else { return }
        selectionVersion += 1
        let version = selectionVersion
        isSwitchingConversation = true
        defer { if selectionVersion == version { isSwitchingConversation = false } }
        do {
            await flushDraft()
            guard selectionVersion == version else { return }
            selectedID = id
            messages = []
            draft = conversations.first { $0.id == id }?.draft ?? ""
            let loaded = try await store.messages(for: id)
            guard selectedID == id, selectionVersion == version else { return }
            messages = loaded
            if let liveMessage, liveMessage.conversationID == id { display(liveMessage) }
            focusRequest += 1
        } catch { notice = error.localizedDescription }
    }

    func newConversation(modelID: String? = nil) async {
        guard let store else { return }
        guard let model = enabledModels.first(where: { $0.id == modelID })
            ?? enabledModels.first(where: { $0.isDefault }) ?? enabledModels.first else {
            notice = "请先添加并启用一个模型。"
            onOpenSettings?()
            return
        }
        do {
            await flushDraft()
            let conversation = ConversationRecord(modelID: model.id)
            try await store.saveConversation(conversation)
            try await reload()
            await select(conversation.id)
        } catch { notice = error.localizedDescription }
    }

    func setDraft(_ value: String) {
        draft = value
        guard let id = selectedID, let store else { return }
        if let index = conversations.firstIndex(where: { $0.id == id }) { conversations[index].draft = value }
        draftTask?.cancel()
        draftTask = Task {
            do {
                try await Task.sleep(for: .milliseconds(250))
                try Task.checkCancellation()
                try await store.saveDraft(value, for: id)
            } catch is CancellationError { } catch { notice = "草稿保存失败：\(error.localizedDescription)" }
        }
    }

    func flushDraft() async {
        draftTask?.cancel()
        guard let selectedID, let store else { return }
        let value = draft
        do { try await store.saveDraft(value, for: selectedID) }
        catch { notice = "草稿保存失败：\(error.localizedDescription)" }
    }

    func rename(_ id: String, title: String) async {
        guard var conversation = conversations.first(where: { $0.id == id }), let store else { return }
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return }
        conversation.title = String(title.prefix(100))
        do { try await store.saveConversation(conversation); try await reload() }
        catch { notice = error.localizedDescription }
    }

    func delete(_ id: String) async {
        guard id != activeConversationID, let store else { return }
        do {
            if selectedID == id { draftTask?.cancel(); selectedID = nil; draft = ""; messages = [] }
            try await store.deleteConversation(id)
            try await reload()
            if selectedID == nil {
                if let next = conversations.first { await select(next.id) }
                else { await newConversation() }
            }
        } catch { notice = error.localizedDescription }
    }

    func switchModel(_ id: String, newSession: Bool) async {
        guard !isCurrentGenerating else { return }
        if newSession { await newConversation(modelID: id); return }
        guard var conversation = selectedConversation, let store else { return }
        do {
            conversation.modelID = id
            conversation.draft = draft
            try await store.saveConversation(conversation)
            try await reload()
        } catch { notice = error.localizedDescription }
    }

    func saveProvider(_ provider: ProviderRecord, key: String, removeKey: Bool = false) async throws {
        guard let store else { return }
        guard !providerBusy(provider.id) else { return }
        _ = try ChatClient.endpoint(provider.baseURL)
        if removeKey { try KeychainStore.remove(provider.keyReference) }
        else if !key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            try KeychainStore.save(key.trimmingCharacters(in: .whitespacesAndNewlines), reference: provider.keyReference)
        }
        try await store.saveProvider(provider)
        try await reload()
    }

    func saveModel(_ model: ModelRecord) async throws {
        guard let store, !modelBusy(model.id) else { return }
        guard !model.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !model.modelID.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw SettingsError.emptyModel
        }
        var clean = model
        clean.name = clean.name.trimmingCharacters(in: .whitespacesAndNewlines)
        clean.modelID = clean.modelID.trimmingCharacters(in: .whitespacesAndNewlines)
        if !clean.enabled { clean.isDefault = false }
        try await store.saveModel(clean)
        try await reload()
    }

    func providerBusy(_ id: String) -> Bool { isGenerating && liveMessage?.providerID == id }
    func modelBusy(_ id: String) -> Bool { isGenerating && liveMessage?.modelID == id }

    private func confirmSending(_ provider: ProviderRecord) -> Bool {
        let consentID = "\(provider.id)|\(provider.baseURL)"
        var approved = UserDefaults.standard.stringArray(forKey: "approvedEndpoints") ?? []
        if approved.contains(consentID) { return true }
        let alert = NSAlert()
        alert.messageText = "将对话发送给\(provider.name)？"
        alert.informativeText = "服务地址：\(provider.baseURL)\n\n本次输入和最近的完整对话将发送给该服务商。API 按账号额度计费，与网页版会员独立。聊天记录保存在本机，未加密。"
        alert.addButton(withTitle: "同意并发送")
        alert.addButton(withTitle: "取消")
        guard alert.runModal() == .alertFirstButtonReturn else { return false }
        approved.append(consentID)
        UserDefaults.standard.set(approved, forKey: "approvedEndpoints")
        return true
    }

    func send(retrying retry: MessageRecord? = nil) {
        guard !isGenerating, !isSwitchingConversation, !isLoading,
              let store, var conversation = selectedConversation else { return }
        guard var model = models.first(where: { $0.id == (retry?.modelID ?? conversation.modelID) }), model.enabled,
              let provider = providers.first(where: { $0.id == model.providerID }), provider.enabled else {
            notice = "当前模型已停用，请切换模型或检查设置。"; onOpenSettings?(); return
        }
        let input: String
        if let retry {
            guard retry.role == .assistant, retry.status != .complete, retry.status != .generating,
                  messages.last?.id == retry.id,
                  let user = messages.first(where: { $0.turnID == retry.turnID && $0.role == .user }) else { return }
            input = user.content
            model.modelID = retry.actualModel
        } else { input = draft.trimmingCharacters(in: .whitespacesAndNewlines) }
        guard !input.isEmpty else { return }
        do {
            guard let key = try KeychainStore.read(provider.keyReference), !key.isEmpty else {
                notice = "请先在设置中保存 \(provider.name) 的 API Key。"; onOpenSettings?(); return
            }
            let context = try ContextBuilder.build(messages: messages, input: input)
            let request = try ChatClient.request(provider: provider, model: model, key: key, messages: context)
            guard confirmSending(provider) else { return }
            let turnID = retry?.turnID ?? UUID().uuidString
            let user = retry == nil ? MessageRecord(conversationID: conversation.id, turnID: turnID, role: .user,
                content: input, providerID: provider.id, modelID: model.id, actualModel: model.modelID) : nil
            var answer = retry ?? MessageRecord(conversationID: conversation.id, turnID: turnID, role: .assistant,
                status: .generating, providerID: provider.id, modelID: model.id, actualModel: model.modelID)
            answer.content = ""; answer.reasoning = ""; answer.error = nil
            answer.finishReason = nil; answer.totalTokens = nil; answer.status = .generating
            conversation.updatedAt = Date()
            if messages.isEmpty { conversation.title = String(input.prefix(20)).replacingOccurrences(of: "\n", with: " ") }
            if retry == nil { conversation.draft = ""; draftTask?.cancel(); draft = "" }
            activeConversationID = conversation.id
            liveMessage = answer
            if let user { messages.append(user) }
            display(answer)
            let savedConversation = conversation
            let initialAnswer = answer
            generation = Task {
                var answer = initialAnswer
                do {
                    try await store.beginTurn(conversation: savedConversation, user: user, assistant: answer)
                    try await reload()
                    try Task.checkCancellation()
                    var renderedAt = Date.distantPast
                    var savedAt = Date()
                    for try await event in client.stream(request) {
                        try Task.checkCancellation()
                        switch event {
                        case .text(let text): answer.content += text
                        case .reasoning(let text): answer.reasoning += text
                        case .finish(let reason): answer.finishReason = reason
                        case .usage(let tokens): answer.totalTokens = tokens
                        case .done: break
                        }
                        let now = Date()
                        if now.timeIntervalSince(renderedAt) >= 0.04 {
                            liveMessage = answer; display(answer); renderedAt = now
                        }
                        if now.timeIntervalSince(savedAt) >= 0.7 {
                            try await store.saveMessage(answer); savedAt = now
                        }
                    }
                    try Task.checkCancellation()
                    guard !answer.content.isEmpty else { throw ChatError.malformedStream }
                    answer.status = .complete
                } catch {
                    if Task.isCancelled || error is CancellationError || (error as? URLError)?.code == .cancelled {
                        answer.status = .cancelled
                    } else {
                        answer.status = .failed
                        answer.error = Self.friendlyError(error)
                    }
                }
                liveMessage = answer
                display(answer)
                do { try await store.saveMessage(answer); try await reload() }
                catch { notice = "回答保存失败：\(error.localizedDescription)" }
                display(answer)
                liveMessage = nil; activeConversationID = nil; generation = nil
            }
        } catch { notice = error.localizedDescription }
    }

    static func friendlyError(_ error: Error) -> String {
        if let error = error as? ChatError { return error.localizedDescription }
        if let error = error as? URLError {
            return error.code == .timedOut ? "网络请求超时，可手动重试。" : "网络连接失败，请检查网络后手动重试。"
        }
        return "请求未能完成，请检查服务配置后重试。"
    }

    private func display(_ answer: MessageRecord) {
        guard selectedID == answer.conversationID else { return }
        if let index = messages.firstIndex(where: { $0.id == answer.id }) { messages[index] = answer }
        else { messages.append(answer) }
    }

    func stop() { generation?.cancel() }
    func shutdown() async {
        stop(); await generation?.value; await flushDraft()
        client.session.invalidateAndCancel()
    }
}

enum SettingsError: LocalizedError {
    case emptyModel
    var errorDescription: String? { "显示名称和 model ID 不能为空。" }
}
