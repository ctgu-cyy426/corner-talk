import Foundation
import GRDB

actor ChatStore {
    private let database: DatabaseQueue

    init(path: String? = nil) throws {
        if let path {
            database = try DatabaseQueue(path: path)
        } else {
            let folder = try FileManager.default.url(for: .applicationSupportDirectory,
                in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("CornerTalk")
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            database = try DatabaseQueue(path: folder.appendingPathComponent("chat.sqlite").path)
        }
        var migrator = DatabaseMigrator()
        migrator.registerMigration("initial_schema") { db in
            try db.create(table: "providers") { t in
                t.primaryKey("id", .text)
                t.column("kind", .text).notNull()
                t.column("name", .text).notNull()
                t.column("baseURL", .text).notNull()
                t.column("enabled", .boolean).notNull()
            }
            try db.create(table: "models") { t in
                t.primaryKey("id", .text)
                t.column("providerID", .text).notNull().references("providers", onDelete: .restrict)
                t.column("name", .text).notNull()
                t.column("modelID", .text).notNull()
                t.column("enabled", .boolean).notNull()
                t.column("isDefault", .boolean).notNull()
                t.column("supportsThinking", .boolean).notNull()
            }
            try db.create(table: "conversations") { t in
                t.primaryKey("id", .text)
                t.column("title", .text).notNull()
                t.column("modelID", .text).notNull().references("models", onDelete: .restrict)
                t.column("draft", .text).notNull()
                t.column("createdAt", .datetime).notNull()
                t.column("updatedAt", .datetime).notNull().indexed()
            }
            try db.create(table: "messages") { t in
                t.primaryKey("id", .text)
                t.column("conversationID", .text).notNull().references("conversations", onDelete: .cascade).indexed()
                t.column("turnID", .text).notNull().indexed()
                t.column("role", .text).notNull()
                t.column("content", .text).notNull()
                t.column("reasoning", .text).notNull()
                t.column("status", .text).notNull()
                t.column("providerID", .text).notNull().references("providers", onDelete: .restrict)
                t.column("modelID", .text).notNull().references("models", onDelete: .restrict)
                t.column("actualModel", .text).notNull()
                t.column("createdAt", .datetime).notNull()
                t.column("error", .text)
                t.column("finishReason", .text)
                t.column("totalTokens", .integer)
            }
            try ProviderRecord(id: "deepseek", kind: .deepSeek, name: "DeepSeek",
                               baseURL: "https://api.deepseek.com").insert(db)
            try ProviderRecord(id: "doubao", kind: .doubao, name: "豆包 · 火山方舟",
                               baseURL: "https://ark.cn-beijing.volces.com/api/v3").insert(db)
            try ModelRecord(id: "deepseek-flash", providerID: "deepseek", name: "DeepSeek Flash",
                            modelID: "deepseek-flash", isDefault: true).insert(db)
            try ModelRecord(id: "deepseek-pro", providerID: "deepseek", name: "DeepSeek V4 Pro",
                            modelID: "deepseek-v4-pro").insert(db)
        }
        try migrator.migrate(database)
        try database.write { db in
            try db.execute(sql: "UPDATE messages SET status = 'interrupted', error = ? WHERE status = 'generating'",
                           arguments: ["应用在回答完成前退出，可手动重试。"])
        }
    }

    func snapshot() throws -> StoreSnapshot {
        try database.read { db in
            StoreSnapshot(
                conversations: try ConversationRecord.order(Column("updatedAt").desc).fetchAll(db),
                providers: try ProviderRecord.order(Column("id")).fetchAll(db),
                models: try ModelRecord.order(Column("name")).fetchAll(db))
        }
    }

    func messages(for id: String) throws -> [MessageRecord] {
        try database.read { db in
            try MessageRecord.filter(Column("conversationID") == id).order(Column("createdAt"), Column("rowid")).fetchAll(db)
        }
    }

    func saveConversation(_ conversation: ConversationRecord) throws {
        try database.write { db in try conversation.save(db) }
    }

    func saveDraft(_ draft: String, for id: String) throws {
        try database.write { db in
            try db.execute(sql: "UPDATE conversations SET draft = ? WHERE id = ?", arguments: [draft, id])
        }
    }

    func saveMessage(_ message: MessageRecord) throws {
        try database.write { db in try message.save(db) }
    }

    func beginTurn(conversation: ConversationRecord, user: MessageRecord?, assistant: MessageRecord) throws {
        try database.write { db in
            try conversation.save(db)
            if let user { try user.insert(db) }
            try assistant.save(db)
        }
    }

    func deleteConversation(_ id: String) throws {
        try database.write { db in _ = try ConversationRecord.deleteOne(db, key: id) }
    }

    func saveProvider(_ provider: ProviderRecord) throws {
        try database.write { db in try provider.save(db) }
    }

    func saveModel(_ model: ModelRecord) throws {
        try database.write { db in
            if model.isDefault { try db.execute(sql: "UPDATE models SET isDefault = 0") }
            try model.save(db)
        }
    }
}
