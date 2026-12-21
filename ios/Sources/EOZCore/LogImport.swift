import Foundation

public struct LogLocation: Sendable, Equatable {
    public let y: Double
    public let x: Double
    public let z: Double
}

public struct LogSummary: Sendable {
    public struct Drop: Identifiable, Sendable, Equatable {
        public let id: Int
        public let item: String
        public let source: String?
        public let zone: String?
    }

    public struct Target: Identifiable, Sendable {
        public var id: String { name }
        public let name: String
        public let damage: Int
    }

    public fileprivate(set) var zone: String?
    public fileprivate(set) var location: LogLocation?
    public fileprivate(set) var damage = 0
    public fileprivate(set) var kills = 0
    public fileprivate(set) var totalDrops = 0
    public fileprivate(set) var drops: [Drop] = []
    public fileprivate(set) var targets: [Target] = []
}

public enum LogImport {
    public static let byteLimit = 25 * 1024 * 1024
    public static let displayedDropLimit = 200

    public enum Failure: LocalizedError {
        case tooLarge, unrecognized

        public var errorDescription: String? {
            switch self {
            case .tooLarge: "Choose an EverQuest log no larger than 25 MiB."
            case .unrecognized: "No EverQuest log timestamps were found. Choose an eqlog_*.txt file."
            }
        }
    }

    public static func read(_ url: URL) throws -> LogSummary {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var data = Data()
        while let chunk = try handle.read(upToCount: 64 * 1024), !chunk.isEmpty {
            try Task.checkCancellation()
            guard data.count + chunk.count <= byteLimit else { throw Failure.tooLarge }
            data.append(chunk)
        }
        return try parse(data)
    }

    public static func parse(_ data: Data) throws -> LogSummary {
        guard data.count <= byteLimit else { throw Failure.tooLarge }
        let text = String(data: data, encoding: .utf8)
            ?? String(data: data, encoding: .windowsCP1252)
            ?? String(decoding: data, as: UTF8.self)
        var summary = LogSummary()
        var recognized = false
        var targets: [String: Int] = [:]
        var lineCount = 0
        text.enumerateLines { line, stop in
            lineCount += 1
            if lineCount.isMultiple(of: 256), Task.isCancelled { stop = true; return }
            guard line.utf8.count <= 16_384, let body = captures(timestamp, line)?.first else { return }
            recognized = true
            let decoded = replacing(nativeLink, in: replacing(textLink, in: body, with: "$1"), with: "$1")
                .trimmingCharacters(in: .whitespaces)
            let message = decoded.hasPrefix("--") && decoded.hasSuffix("--") && decoded.count > 4
                ? String(decoded.dropFirst(2).dropLast(2)) : decoded

            if let zone = captures(zoneEntry, message)?.first {
                if captures(areaRule, zone) == nil {
                    summary.zone = zone
                    summary.location = nil
                }
            } else if let matches = captures(location, message), let y = Double(matches[0]),
                      let x = Double(matches[1]), let z = Double(matches[2]), y.isFinite, x.isFinite, z.isFinite {
                summary.location = LogLocation(y: y, x: x, z: z)
            } else if captures(kill, message) != nil {
                summary.kills += 1
            } else if let matches = captures(lootFrom, message) ?? captures(loot, message) {
                summary.totalDrops += 1
                summary.drops.append(.init(id: lineCount, item: matches[0], source: matches.dropFirst().first, zone: summary.zone))
                if summary.drops.count > displayedDropLimit * 2 { summary.drops.removeFirst(displayedDropLimit) }
            } else if let matches = captures(spell, message) ?? captures(dot, message) ?? captures(melee, message),
                      let amount = Int(matches[1].replacingOccurrences(of: ",", with: "")), amount > 0,
                      amount <= Int.max - summary.damage {
                summary.damage += amount
                let name = matches[0]
                if targets[name] != nil || targets.count < 2_000 {
                    targets[name, default: 0] += amount
                }
            }
        }
        try Task.checkCancellation()
        guard recognized else { throw Failure.unrecognized }
        summary.drops = Array(summary.drops.suffix(displayedDropLimit).reversed())
        summary.targets = targets.map { .init(name: $0.key, damage: $0.value) }.sorted {
            $0.damage == $1.damage ? $0.name < $1.name : $0.damage > $1.damage
        }
        return summary
    }

    private static func regex(_ pattern: String) -> NSRegularExpression {
        // Patterns below are static literals, never user-supplied.
        try! NSRegularExpression(pattern: pattern, options: .caseInsensitive)
    }

    private static let timestamp = regex(#"^\uFEFF?\[(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) [A-Za-z]{3}\s+\d{1,2} \d{2}:\d{2}:\d{2} \d{4}\]\s*(.*)$"#)
    private static let zoneEntry = regex(#"^You have entered (.+?)\.?$"#)
    private static let areaRule = regex(#"^an? area where\b"#)
    private static let location = regex(#"^Your location is[: ]\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(?=\s|,|$)"#)
    private static let kill = regex(#"^You have slain .+!$"#)
    private static let lootFrom = regex(#"^You (?:have )?(?:loot|looted|receive|received|acquire|acquired)\s+(.+?)\s+from\s+(.+?)[.!]*$"#)
    private static let loot = regex(#"^You (?:have )?(?:loot|looted|receive|received|acquire|acquired)\s+(.+?)[.!]*$"#)
    private static let spell = regex(#"^You hit (.+?) for ([\d,]+) points? of [\w-]+ damage by .+?\.(?:\s*\([^)]+\))?$"#)
    private static let dot = regex(#"^(.+?) has taken ([\d,]+) damage from your .+?\.(?:\s*\([^)]+\))?$"#)
    private static let melee = regex(#"^You (?!try\b)\w+ (?:on )?(.+?) for ([\d,]+) points? of damage\.?(?:\s*\([^)]+\))?$"#)
    private static let nativeLink = regex(#"\x12[0-9a-f]{56}([^\x12\r\n]{1,240})\x12"#)
    private static let textLink = regex(#"\\a(?:ITEM|PC)\s+[^:]*:([^\\]*?)\\/a"#)

    private static func replacing(_ regex: NSRegularExpression, in text: String, with replacement: String) -> String {
        regex.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: replacement)
    }

    private static func captures(_ regex: NSRegularExpression, _ text: String) -> [String]? {
        guard let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
        return (1..<match.numberOfRanges).compactMap { index in
            Range(match.range(at: index), in: text).map { String(text[$0]) }
        }
    }
}
