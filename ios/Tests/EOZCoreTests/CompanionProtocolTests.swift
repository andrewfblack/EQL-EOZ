import Foundation
import XCTest
@testable import EOZCore

final class CompanionProtocolTests: XCTestCase {
    private let pin = String(repeating: "a", count: 64)
    private let key = String(repeating: "A", count: 43)

    func testPairingAcceptsOnlyCanonicalPrivateAddresses() throws {
        for ip in ["192.168.1.10", "10.5.1.4", "172.16.0.2", "172.31.0.2"] {
            let pairing = try XCTUnwrap(Pairing(" EOZ1 \(ip):53149 \(pin) \(key)\n"))
            XCTAssertEqual(pairing.endpoint.absoluteString, "https://\(ip):53149/companion/v1/session")
        }
        for ip in ["127.0.0.1", "172.15.0.2", "172.32.0.1", "8.8.8.8", "100.64.0.3", "192.168.001.4", "192.168.1.256", "[::1]", "192.168.0.1@domain.test"] {
            XCTAssertNil(Pairing("EOZ1 \(ip):53149 \(pin) \(key)"))
        }
        XCTAssertNil(Pairing("EOZ1 192.168.0.1:443 \(pin) \(key)"))
        XCTAssertNil(Pairing("EOZ2 192.168.0.1:53149 \(pin) \(key)"))
        XCTAssertNil(Pairing("EOZ1 192.168.0.1:53149 \(pin.dropFirst()) \(key)"))
        XCTAssertNil(Pairing("EOZ1 192.168.0.1:53149 \(pin) \(key.dropFirst())+"))
    }

    func testSnapshotPreservesDisplayedCoordinateOrderAndMissingMetrics() throws {
        let json = #"{"schemaVersion":1,"following":true,"zone":"Test Zone","location":{"y":-3,"x":7,"z":2},"damage":null,"kills":0,"loot":5}"#
        let snapshot = try JSONDecoder().decode(CompanionSnapshot.self, from: Data(json.utf8))
        XCTAssertEqual(snapshot.schemaVersion, 1)
        XCTAssertEqual(snapshot.location?.y, -3)
        XCTAssertEqual(snapshot.location?.x, 7)
        XCTAssertNil(snapshot.damage)
        XCTAssertEqual(snapshot.kills, 0)
        XCTAssertEqual(snapshot.loot, 5)
    }
}
