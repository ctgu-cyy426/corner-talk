// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "CornerTalk",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "CornerTalk", targets: ["CornerTalk"])],
    dependencies: [
        .package(url: "https://github.com/groue/GRDB.swift.git", exact: "7.12.1"),
        .package(url: "https://github.com/gonzalezreal/swift-markdown-ui.git", exact: "2.4.1")
    ],
    targets: [
        .executableTarget(
            name: "CornerTalk",
            dependencies: [
                .product(name: "GRDB", package: "GRDB.swift"),
                .product(name: "MarkdownUI", package: "swift-markdown-ui")
            ],
            path: ".",
            exclude: [".docs", "resources", "corner_talk_tests", "corner_talk.xcodeproj", "Makefile", "scripts", "build"],
            sources: ["app", "core", "design", "features", "windows"]
        ),
        .testTarget(name: "CornerTalkTests", dependencies: ["CornerTalk"], path: "corner_talk_tests")
    ]
)
