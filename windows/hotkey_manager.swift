import Carbon

private func cornerHotKeyHandler(_ next: EventHandlerCallRef?, _ event: EventRef?,
                                 _ context: UnsafeMutableRawPointer?) -> OSStatus {
    guard let context else { return OSStatus(eventNotHandledErr) }
    let manager = Unmanaged<HotKeyManager>.fromOpaque(context).takeUnretainedValue()
    MainActor.assumeIsolated { manager.onPress?() }
    return noErr
}

@MainActor final class HotKeyManager {
    var onPress: (() -> Void)?
    private var handler: EventHandlerRef?
    private var hotKey: EventHotKeyRef?

    func register(key: Int, modifiers: Int) -> OSStatus {
        if let hotKey { UnregisterEventHotKey(hotKey); self.hotKey = nil }
        if handler == nil {
            var event = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
            let result = InstallEventHandler(GetApplicationEventTarget(), cornerHotKeyHandler, 1, &event,
                Unmanaged.passUnretained(self).toOpaque(), &handler)
            guard result == noErr else { return result }
        }
        let id = EventHotKeyID(signature: 0x43544C4B, id: 1)
        return RegisterEventHotKey(UInt32(key), UInt32(modifiers), id, GetApplicationEventTarget(), 0, &hotKey)
    }
    func cleanup() {
        if let hotKey { UnregisterEventHotKey(hotKey) }
        if let handler { RemoveEventHandler(handler) }
        hotKey = nil; handler = nil
    }
}
