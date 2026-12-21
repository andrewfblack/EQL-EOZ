import Foundation

public struct Pairing: Equatable, Sendable {
    public let host: String
    public let fingerprint: String
    public let token: String

    public var endpoint: URL {
        // The parser admits only canonical decimal IPv4 octets.
        URL(string: "https://\(host):53149/companion/v1/session")!
    }

    public init?(_ code: String) {
        guard code.utf8.count <= 256 else { return nil }
        let fields = code.split(whereSeparator: \.isWhitespace)
        guard fields.count == 4, fields[0] == "EOZ1" else { return nil }
        let address = fields[1].split(separator: ":", omittingEmptySubsequences: false)
        guard address.count == 2, address[1] == "53149" else { return nil }
        let octets = address[0].split(separator: ".", omittingEmptySubsequences: false)
        let bytes = octets.compactMap { UInt8($0) }
        guard octets.count == 4, bytes.count == 4,
              bytes.map(String.init).joined(separator: ".") == address[0],
              bytes[0] == 10 || (bytes[0] == 172 && (16...31).contains(bytes[1])) || (bytes[0] == 192 && bytes[1] == 168),
              fields[2].utf8.count == 64, fields[2].utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              fields[3].utf8.count == 43, fields[3].utf8.allSatisfy({ (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 95 }) else { return nil }
        host = String(address[0])
        fingerprint = String(fields[2])
        token = String(fields[3])
    }
}

public struct CompanionSnapshot: Decodable, Sendable {
    public struct Location: Decodable, Sendable {
        public let y: Double
        public let x: Double
        public let z: Double
    }

    public let schemaVersion: Int
    public let following: Bool
    public let zone: String?
    public let location: Location?
    public let damage: Int?
    public let kills: Int?
    public let loot: Int?
}
