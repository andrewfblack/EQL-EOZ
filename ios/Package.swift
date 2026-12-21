// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "EyeOfZommCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "EOZCore", targets: ["EOZCore"])],
    targets: [.target(name: "EOZCore"), .testTarget(name: "EOZCoreTests", dependencies: ["EOZCore"])]
)
