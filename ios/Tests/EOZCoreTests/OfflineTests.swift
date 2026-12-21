import Foundation
import XCTest
@testable import EOZCore

final class OfflineTests: XCTestCase {
    func testCatalogSearchAndLootKeepZoneAndInstanceBoundaries() throws {
        let catalog = try Catalog(data: Data(Self.fixture.utf8))
        let found = catalog.search(.zones, query: "east_hold", limit: 1)
        guard case .zone(let zone) = try XCTUnwrap(found.entries.first) else { return XCTFail("Expected alias match") }
        XCTAssertEqual(zone.name, "Éast Hold")
        XCTAssertFalse(found.hasMore)
        let npcs = catalog.npcs(in: zone)
        XCTAssertEqual(npcs.count, 2)
        let raid = try XCTUnwrap(npcs.first { $0.isRaid })
        let normal = try XCTUnwrap(npcs.first { !$0.isRaid })
        XCTAssertEqual(catalog.authoredLoot(for: raid).map(\.name), ["Raid Helm"])
        XCTAssertEqual(catalog.authoredLoot(for: normal).map(\.name), ["Guard Helm"])
        XCTAssertEqual(catalog.reportedLoot(for: raid).flatMap(\.items).map(\.reports), [4])
        XCTAssertEqual(catalog.reportedLoot(for: normal).flatMap(\.items).map(\.reports), [6])
        XCTAssertTrue(catalog.search(.items, query: "helm head", limit: 1).hasMore)
        XCTAssertEqual(Catalog.wikiURL(for: "Odd + #name")?.absoluteString,
                       "https://eqlwiki.com/index.php?title=Odd%20%2B%20%23name")
    }

    func testPreparedCatalogDecodesWhenProvided() throws {
        guard let path = ProcessInfo.processInfo.environment["EOZ_TEST_CATALOG"] else {
            throw XCTSkip("Set EOZ_TEST_CATALOG to the prepared catalog path.")
        }
        let catalog = try Catalog(data: Data(contentsOf: URL(fileURLWithPath: path)))
        for kind in Catalog.Kind.allCases {
            XCTAssertFalse(catalog.search(kind, query: "", limit: 5).entries.isEmpty)
        }
    }

    func testLogRecognizesPersonalDamageKillsAndExplicitLootOnly() throws {
        let stamp = "[Sun Dec 21 11:22:33 2025] "
        let lines = [
            "You have entered Test Hold.",
            "Your Location is -12.5, 40, 3.0, Heading 250",
            "You have entered an area where binding is disabled.",
            "You slash a training dummy for 1,000 points of damage.",
            "You hit a training dummy for 250 points of fire damage by Heat.",
            "a training dummy has taken 20 damage from your Ember.",
            "You try to slash a training dummy, but miss!",
            "a training dummy hits YOU for 50 points of damage.",
            "You have slain a training dummy!",
            #"--You have looted \aITEM 1 2:Demo Charm\/a from a training dummy.--"#,
            "You looted Unattributed Item.",
            "Another player looted Demo Charm."
        ]
        let log = Data( ("\u{FEFF}" + lines.map { stamp + $0 }.joined(separator: "\r\n")).utf8 )
        let summary = try LogImport.parse(log)
        XCTAssertEqual(summary.zone, "Test Hold")
        XCTAssertEqual(summary.location, LogLocation(y: -12.5, x: 40, z: 3))
        XCTAssertEqual(summary.damage, 1_270)
        XCTAssertEqual(summary.targets.first?.name, "a training dummy")
        XCTAssertEqual(summary.kills, 1)
        XCTAssertEqual(summary.totalDrops, 2)
        XCTAssertEqual(summary.drops.map(\.item), ["Unattributed Item", "Demo Charm"])
        XCTAssertNil(summary.drops.first?.source)
        XCTAssertEqual(summary.drops.last?.source, "a training dummy")
        let moved = try LogImport.parse(log + Data(("\n" + stamp + "You have entered Somewhere Else.").utf8))
        XCTAssertEqual(moved.zone, "Somewhere Else")
        XCTAssertNil(moved.location)
    }

    func testLogRejectsUnrelatedFilesAndBoundsVisibleLoot() throws {
        XCTAssertThrowsError(try LogImport.parse(Data("Some other text file".utf8)))
        XCTAssertThrowsError(try LogImport.parse(Data(count: LogImport.byteLimit + 1)))
        let lines = (0..<450).map { "[Mon Dec 21 11:22:33 2026] You looted Sample \($0).\n" }.joined()
        let summary = try LogImport.parse(Data(lines.utf8))
        XCTAssertEqual(summary.totalDrops, 450)
        XCTAssertEqual(summary.drops.count, LogImport.displayedDropLimit)
        XCTAssertEqual(summary.drops.first?.item, "Sample 449")
    }

    private static let fixture = """
    {"meta":{"schemaVersion":3,"version":"test","observedDropsVersion":1},
    "zones":[{"name":"Éast Hold","aliases":["east_hold","ehold"]},{"name":"West Hold"}],
    "npcs":[{"name":"Guardian","zone":"ehold","instanceType":"raid"},
            {"name":"Guardian","zone":"Éast Hold"},{"name":"Guardian","zone":"West Hold"}],
    "items":[{"name":"Raid Helm","slots":["HEAD"],"dropSources":[{"name":"Guardian","zone":"Éast Hold","raidInstance":true}]},
             {"name":"Guard Helm","slots":["HEAD"],"dropSources":[{"name":"Guardian","zone":"ehold"}]},
             {"name":"West Helm","dropSources":[{"name":"Guardian","zone":"West Hold"}]}],
    "observedDrops":{"Guardian":[{"zone":"Éast Hold","instance":"raid","items":[{"item":"Raid Helm","reports":4}]},
                  {"zone":"ehold","instance":"normal","items":[{"item":"Guard Helm","reports":6}]},
                  {"zone":"West Hold","instance":"normal","items":[{"item":"West Helm","reports":8}]}]}}
    """
}
