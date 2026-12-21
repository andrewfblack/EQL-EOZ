import Foundation

public struct CatalogPack: Decodable, Sendable {
    public struct Metadata: Decodable, Sendable {
        public let schemaVersion: Int
        public let version: String
        public let currentEra: String?
        public let sample: Bool?
        public let observedDropsVersion: Int?
    }

    public struct Zone: Decodable, Hashable, Sendable {
        public let name: String
        public let wikiTitle: String?
        public let aliases: [String]?
    }

    public struct NPC: Decodable, Hashable, Sendable {
        public let name: String
        public let zone: String
        public let categoryZones: [String]?
        public let aliases: [String]?
        public let wikiTitle: String?
        public let era: String?
        public let levelMin: Double?
        public let levelMax: Double?
        public let loc: [Double]?
        public let spellLoot: [String]?
        public let instanceType: String?
        public let raidInstance: Bool?

        public var isRaid: Bool { instanceType == "raid" || raidInstance == true }
    }

    public struct Item: Decodable, Hashable, Sendable {
        public struct Source: Decodable, Hashable, Sendable {
            public let name: String
            public let zone: String?
            public let instanceType: String?
            public let raidInstance: Bool?

            public var isRaid: Bool { instanceType == "raid" || raidInstance == true }
        }

        public let name: String
        public let wikiTitle: String?
        public let era: String?
        public let classes: [String]?
        public let slots: [String]?
        public let displayLines: [String]?
        public let stats: [String: Double]?
        public let dropSources: [Source]?

        public var bookmarkKey: String { wikiTitle ?? name }
    }

    public struct ReportScope: Decodable, Hashable, Sendable {
        public struct Row: Decodable, Hashable, Sendable {
            public let item: String
            public let reports: Int
        }

        public let zone: String
        public let instance: String
        public let difficulty: String?
        public let items: [Row]
    }

    public let meta: Metadata
    public let zones: [Zone]
    public let npcs: [NPC]
    public let items: [Item]
    public let observedDrops: [String: [ReportScope]]?
}

public struct Catalog: Sendable {
    public enum Kind: String, CaseIterable, Sendable {
        case zones = "Zones", npcs = "NPCs", items = "Items"
    }

    public enum Entry: Hashable, Sendable {
        case zone(CatalogPack.Zone), npc(CatalogPack.NPC), item(CatalogPack.Item)
    }

    public let metadata: CatalogPack.Metadata
    private let zoneKeys: [String: String]
    private let npcsByZone: [String: [CatalogPack.NPC]]
    private let itemsBySource: [String: [CatalogPack.Item]]
    private let observedDrops: [String: [CatalogPack.ReportScope]]
    private let searchIndex: [Kind: [(entry: Entry, terms: String)]]

    public init(data: Data) throws {
        let pack = try JSONDecoder().decode(CatalogPack.self, from: data)
        guard pack.meta.schemaVersion == 3 else {
            throw CatalogError.unsupportedSchema
        }
        metadata = pack.meta
        observedDrops = pack.meta.observedDropsVersion == 1 ? (pack.observedDrops ?? [:]) : [:]
        let zones = Self.sortedUnique(pack.zones, by: \.name)
        let npcs = Self.sortedUnique(pack.npcs, by: \.name)
        let items = Self.sortedUnique(pack.items, by: \.name)
        searchIndex = [
            .zones: zones.map { (.zone($0), Self.terms([$0.name, $0.wikiTitle ?? ""] + ($0.aliases ?? []))) },
            .npcs: npcs.map { (.npc($0), Self.terms([$0.name, $0.wikiTitle ?? "", $0.zone] + ($0.aliases ?? []))) },
            .items: items.map { (.item($0), Self.terms([$0.name, $0.wikiTitle ?? "", $0.era ?? ""] + ($0.slots ?? []))) }
        ]

        // Resolve exact display names first; ambiguous aliases resolve to no zone.
        let exact = Dictionary(grouping: zones, by: { Self.key($0.name) })
        var candidates: [String: Set<String>] = [:]
        for zone in zones {
            for title in [zone.wikiTitle].compactMap({ $0 }) + (zone.aliases ?? []) {
                candidates[Self.key(title), default: []].insert(Self.key(zone.name))
            }
        }
        var keys = candidates.compactMapValues { $0.count == 1 ? $0.first : nil }
        for (key, _) in exact { keys[key] = key }
        zoneKeys = keys

        var zoneIndex: [String: [CatalogPack.NPC]] = [:]
        for npc in npcs {
            let names = Set(([npc.zone] + (npc.categoryZones ?? [])).map(Self.key).map { keys[$0] ?? $0 })
            for name in names { zoneIndex[name, default: []].append(npc) }
        }
        npcsByZone = zoneIndex

        var sourceIndex: [String: [CatalogPack.Item]] = [:]
        for item in items {
            for name in Set((item.dropSources ?? []).map { Self.key($0.name) }) {
                sourceIndex[name, default: []].append(item)
            }
        }
        itemsBySource = sourceIndex
    }

    public func npcs(in zone: CatalogPack.Zone) -> [CatalogPack.NPC] {
        npcsByZone[zoneKey(zone.name)] ?? []
    }

    public func authoredLoot(for npc: CatalogPack.NPC) -> [CatalogPack.Item] {
        guard !npc.zone.isEmpty else { return [] }
        let names = Set([npc.name, npc.wikiTitle ?? npc.name].map(Self.key))
        let zone = zoneKey(npc.zone)
        return Self.sortedUnique(names.flatMap { itemsBySource[$0] ?? [] }.filter { item in
            (item.dropSources ?? []).contains { source in
                names.contains(Self.key(source.name)) && source.isRaid == npc.isRaid && source.zone.map { zoneKey($0) == zone } == true
            }
        }, by: \.name)
    }

    public func reportedLoot(for npc: CatalogPack.NPC) -> [CatalogPack.ReportScope] {
        guard !npc.zone.isEmpty else { return [] }
        let zone = zoneKey(npc.zone)
        return (observedDrops[npc.name] ?? []).filter {
            zoneKey($0.zone) == zone && $0.instance == (npc.isRaid ? "raid" : "normal")
        }
    }

    public func search(_ kind: Kind, query: String, limit: Int) -> (entries: [Entry], hasMore: Bool) {
        let words = Self.key(String(query.prefix(120))).split(whereSeparator: \.isWhitespace)
        var results: [Entry] = []
        for row in searchIndex[kind] ?? [] where words.allSatisfy({ row.terms.contains($0) }) {
            if results.count >= max(0, limit) { return (results, true) }
            results.append(row.entry)
        }
        return (results, false)
    }

    private static func terms(_ fields: [String]) -> String { key(fields.joined(separator: " ")) }

    public static func wikiURL(for title: String) -> URL? {
        guard !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        var components = URLComponents()
        components.scheme = "https"
        components.host = "eqlwiki.com"
        components.path = "/index.php"
        components.queryItems = [URLQueryItem(name: "title", value: title)]
        // MediaWiki treats '+' in the query as a space unless it is escaped.
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return components.url
    }

    private func zoneKey(_ value: String) -> String {
        let key = Self.key(value)
        return zoneKeys[key] ?? key
    }

    private static func key(_ value: String) -> String {
        value.replacingOccurrences(of: "_", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "en_US_POSIX"))
    }

    private static func sortedUnique<Row: Hashable>(_ rows: [Row], by name: KeyPath<Row, String>) -> [Row] {
        var seen = Set<Row>()
        return rows.filter { seen.insert($0).inserted }.sorted {
            $0[keyPath: name].localizedStandardCompare($1[keyPath: name]) == .orderedAscending
        }
    }
}

public enum CatalogError: LocalizedError {
    case unsupportedSchema

    public var errorDescription: String? { "This version of Eye of Zomm requires a schema 3 catalog." }
}
