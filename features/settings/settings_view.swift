import SwiftUI
import ServiceManagement

struct SettingsView: View {
    @Bindable var state: AppState
    @State private var tab = "providers"
    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 10) {
                    CornerMark(color: state.theme.accent, size: 30)
                    VStack(alignment: .leading, spacing: 3) {
                        Text("CornerTalk").font(.system(size: 14, weight: .semibold, design: .rounded))
                        Text("把一角留给灵感").font(.system(size: 10)).foregroundStyle(.secondary)
                    }
                }.padding(.bottom, 24).padding(.top, 8)
                nav("providers", title: "服务商", symbol: "network")
                nav("models", title: "模型", symbol: "square.stack.3d.up")
                nav("appearance", title: "外观", symbol: "paintpalette")
                nav("general", title: "通用", symbol: "gearshape")
                Spacer()
                Text("CornerTalk  0.1\n本地优先 · 随点随聊").font(.system(size: 10)).foregroundStyle(.tertiary).lineSpacing(5)
            }.padding(20).frame(width: 170).background(state.theme.accent.opacity(0.035))
            Divider()
            Group {
                switch tab {
                case "models": ModelsSettings(state: state)
                case "appearance": appearance
                case "general": GeneralSettings(state: state)
                default: ProvidersSettings(state: state)
                }
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .frame(width: 720, height: 580).background(state.theme.background)
        .tint(state.theme.ink)
    }
    private func nav(_ id: String, title: String, symbol: String) -> some View {
        Button { tab = id } label: {
            Label(title, systemImage: symbol).font(.system(size: 12, weight: .medium))
                .frame(maxWidth: .infinity, alignment: .leading).padding(11)
                .background(tab == id ? state.theme.accent.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: 10))
                .contentShape(Rectangle())
        }.buttonStyle(.plain)
    }
    private var appearance: some View {
        VStack(alignment: .leading, spacing: 22) {
            settingsHeading("留一个喜欢的角落", subtitle: "三个气质，同一种安静陪伴。")
            ForEach(TalkTheme.allCases) { theme in
                Button { state.theme = theme } label: {
                    HStack(spacing: 16) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 12).fill(theme.background)
                            CornerMark(color: theme.accent, size: 24)
                        }.frame(width: 64, height: 48).overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(.gray.opacity(0.15)))
                        VStack(alignment: .leading, spacing: 5) {
                            Text(theme.title).font(.system(size: 13, weight: .medium))
                            Text(theme.subtitle).font(.system(size: 11)).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Image(systemName: state.theme == theme ? "checkmark.circle.fill" : "circle").foregroundStyle(theme.accent)
                    }.padding(14).background(state.theme.card, in: RoundedRectangle(cornerRadius: 14))
                        .contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
            HStack {
                Text("聊天字号").font(.system(size: 12))
                Slider(value: $state.textScale, in: 1...1.4, step: 0.1)
                Text("\(Int(state.textScale * 100))%").font(.system(size: 11, design: .monospaced)).frame(width: 40)
            }
            Text("极光玻璃跟随系统深浅模式；暖纸与石墨使用各自的明暗配色。")
                .font(.system(size: 11)).foregroundStyle(.secondary)
            Spacer()
        }.padding(28)
    }
}

func settingsHeading(_ title: String, subtitle: String) -> some View {
    VStack(alignment: .leading, spacing: 8) {
        Text(title).font(.system(size: 22, weight: .medium))
        Text(subtitle).font(.system(size: 11)).foregroundStyle(.secondary)
    }.frame(maxWidth: .infinity, alignment: .leading)
}

struct ProvidersSettings: View {
    var state: AppState
    @State private var providerID = "deepseek"
    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            settingsHeading("连接你的 AI", subtitle: "密钥只进入 macOS 钥匙串，不写入聊天数据库。")
            Picker("服务商", selection: $providerID) {
                ForEach(state.providers) { Text($0.name).tag($0.id) }
            }.pickerStyle(.segmented)
            if let provider = state.providers.first(where: { $0.id == providerID }) {
                ProviderEditor(state: state, provider: provider).id(provider.id)
            }
            Spacer()
            Text("聊天记录以明文保存在 Application Support/CornerTalk。\n首次发送及服务地址变化后会征求同意；API 额度与网页版会员独立。")
                .font(.system(size: 11)).foregroundStyle(.secondary).lineSpacing(5)
        }.padding(28)
    }
}

struct ProviderEditor: View {
    var state: AppState
    @State var provider: ProviderRecord
    @State private var key = ""
    @State private var hasKey = false
    @State private var result: String?
    @State private var removing = false
    @State private var saving = false
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 7) {
                Text("名称").font(.system(size: 11)).foregroundStyle(.secondary)
                TextField("服务商名称", text: $provider.name)
            }
            VStack(alignment: .leading, spacing: 7) {
                Text("HTTPS Base URL").font(.system(size: 11)).foregroundStyle(.secondary)
                TextField("https://…", text: $provider.baseURL)
                Text("保留服务路径，不需要添加 /chat/completions。")
                    .font(.system(size: 10)).foregroundStyle(.tertiary)
            }
            VStack(alignment: .leading, spacing: 7) {
                HStack {
                    Text("API Key").font(.system(size: 11)).foregroundStyle(.secondary)
                    Spacer()
                    Label(hasKey ? "已存入钥匙串" : "尚未配置", systemImage: hasKey ? "checkmark.shield" : "key")
                        .font(.system(size: 10)).foregroundStyle(.secondary)
                }
                SecureField(hasKey ? "留空保留已有密钥；输入以替换" : "粘贴服务商 API Key", text: $key)
            }
            Toggle("启用服务商", isOn: $provider.enabled).font(.system(size: 12))
            HStack {
                Button("保存配置") { save(remove: false) }.buttonStyle(.borderedProminent).disabled(saving)
                Spacer()
                Button("移除密钥", role: .destructive) { removing = true }.disabled(!hasKey || saving)
            }
            if let result { Text(result).font(.system(size: 11)).foregroundStyle(.secondary) }
            if state.providerBusy(provider.id) { Text("正在生成，暂时不能修改此服务商。").font(.system(size: 11)) }
        }
        .textFieldStyle(.roundedBorder).disabled(state.providerBusy(provider.id))
        .task { do { hasKey = try KeychainStore.read(provider.keyReference) != nil } catch { result = error.localizedDescription } }
        .alert("从钥匙串移除 API Key？", isPresented: $removing) {
            Button("取消", role: .cancel) { }
            Button("移除", role: .destructive) { save(remove: true) }
        } message: { Text("不会删除聊天记录，重新配置密钥后仍可继续使用。") }
    }
    private func save(remove: Bool) {
        saving = true
        Task {
            do {
                try await state.saveProvider(provider, key: key, removeKey: remove)
                key = ""; hasKey = try KeychainStore.read(provider.keyReference) != nil
                result = remove ? "密钥已移除。" : "配置已保存。"
            } catch { result = error.localizedDescription }
            saving = false
        }
    }
}

struct ModelsSettings: View {
    var state: AppState
    @State private var editing: ModelRecord?
    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            settingsHeading("选择思考的搭档", subtitle: "模型 ID 以账号已开通的模型为准，可随时编辑。")
            ScrollView {
                VStack(spacing: 8) {
                    ForEach(state.models) { model in
                        Button { editing = model } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 5) {
                                    HStack {
                                        Text(model.name).font(.system(size: 13, weight: .medium))
                                        if model.isDefault { Text("默认").font(.system(size: 9)).foregroundStyle(state.theme.ink) }
                                        if !model.enabled { Text("已停用").font(.system(size: 9)).foregroundStyle(.tertiary) }
                                    }
                                    Text("\(state.providers.first { $0.id == model.providerID }?.name ?? "")  ·  \(model.modelID)")
                                        .font(.system(size: 10, design: .monospaced)).foregroundStyle(.secondary).lineLimit(1)
                                }
                                Spacer()
                                Image(systemName: "pencil").font(.system(size: 11)).foregroundStyle(.tertiary)
                            }.padding(14).background(state.theme.card, in: RoundedRectangle(cornerRadius: 12))
                        }.buttonStyle(.plain).disabled(state.modelBusy(model.id))
                    }
                }
            }
            Button("添加模型", systemImage: "plus") {
                editing = ModelRecord(providerID: "doubao", name: "", modelID: "")
            }
            Text("历史引用的配置仅允许停用，保留所有对话。豆包不预设 model ID，请填写已开通的模型。")
                .font(.system(size: 11)).foregroundStyle(.secondary)
        }.padding(28)
        .sheet(item: $editing) { ModelEditor(state: state, model: $0) }
    }
}

struct ModelEditor: View {
    var state: AppState
    @State var model: ModelRecord
    @State private var error: String?
    @State private var saving = false
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("模型配置").font(.system(size: 20, weight: .medium))
            Picker("服务商", selection: $model.providerID) { ForEach(state.providers) { Text($0.name).tag($0.id) } }
                .disabled(state.models.contains { $0.id == model.id })
            TextField("显示名称", text: $model.name)
            TextField("model ID / 已开通的方舟模型", text: $model.modelID)
            Toggle("启用模型", isOn: $model.enabled)
            Toggle("作为新对话的默认模型", isOn: $model.isDefault).disabled(!model.enabled)
            Toggle("支持 thinking 参数（发送 disabled）", isOn: $model.supportsThinking)
            Text("预置模型使用非思考模式。若该模型不接受 thinking 字段，可关闭此项。")
                .font(.system(size: 11)).foregroundStyle(.secondary)
            if let error { Text(error).font(.system(size: 11)).foregroundStyle(.red) }
            HStack {
                Button("取消") { dismiss() }.keyboardShortcut(.cancelAction)
                Spacer()
                Button("保存") {
                    saving = true
                    Task {
                        do { try await state.saveModel(model); dismiss() }
                        catch { self.error = error.localizedDescription }
                        saving = false
                    }
                }.buttonStyle(.borderedProminent).disabled(saving || state.modelBusy(model.id))
            }
        }.padding(26).frame(width: 420).textFieldStyle(.roundedBorder)
    }
}

struct GeneralSettings: View {
    @Bindable var state: AppState
    @State private var loginStatus = SMAppService.mainApp.status
    @State private var error: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            settingsHeading("随时可达，不打扰", subtitle: "无需辅助功能权限，不占用 Dock。")
            Toggle("锁定悬浮图标位置", isOn: $state.iconLocked)
            Text("默认距屏幕右边和底边各 12pt；解锁后可拖动，不再避让整个 Dock 区域。")
                .font(.system(size: 11)).foregroundStyle(.secondary)
            Button("恢复到屏幕右下角") { state.onResetIconPosition?() }
            Divider()
            HStack {
                Text("全局快捷键")
                Spacer()
                Picker("修饰键", selection: $state.shortcutModifiers) {
                    Text("⌥").tag(2048)
                    Text("⌃⌥").tag(6144)
                    Text("⌘⇧").tag(768)
                }.labelsHidden().frame(width: 85)
                Picker("按键", selection: $state.shortcutKey) {
                    Text("Space").tag(49); Text("K").tag(40); Text("J").tag(38); Text("Return").tag(36)
                }.labelsHidden().frame(width: 100)
            }
            if let shortcutError = state.shortcutError { Text(shortcutError).font(.system(size: 11)).foregroundStyle(.red) }
            Divider()
            Toggle("登录时启动 CornerTalk", isOn: Binding(get: { loginStatus == .enabled }, set: { setLogin($0) }))
            Text(loginDescription).font(.system(size: 11)).foregroundStyle(.secondary)
            if loginStatus == .requiresApproval {
                Button("打开系统登录项设置") { SMAppService.openSystemSettingsLoginItems() }
            }
            if let error { Text(error).font(.system(size: 11)).foregroundStyle(.red) }
            Spacer()
            Text("个人试用版 · macOS 14+\nSpaces、全屏、Stage Manager 和多屏表现需在实际设备上验收。")
                .font(.system(size: 11)).foregroundStyle(.tertiary).lineSpacing(5)
        }.padding(28).font(.system(size: 12))
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            loginStatus = SMAppService.mainApp.status
        }
    }
    private var loginDescription: String {
        switch loginStatus {
        case .enabled: "系统已注册登录项。"
        case .requiresApproval: "需要在系统设置中批准，当前未视为已开启。"
        case .notFound: "系统尚未找到已安装的应用，请先安装签名构建。"
        default: "建议将签名构建安装到 /Applications/CornerTalk.app 后开启。"
        }
    }
    private func setLogin(_ enabled: Bool) {
        guard Bundle.main.bundleURL.pathExtension == "app" else {
            error = "命令行运行不支持可靠的登录项，请使用安装后的 .app。"; return
        }
        do {
            if enabled { try SMAppService.mainApp.register() }
            else { try SMAppService.mainApp.unregister() }
            error = nil
        } catch { self.error = error.localizedDescription }
        loginStatus = SMAppService.mainApp.status
    }
}
