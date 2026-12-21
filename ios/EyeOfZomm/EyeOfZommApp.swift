import EOZCore
import SwiftUI

@main
struct EyeOfZommApp: App {
    var body: some Scene {
        WindowGroup { CompanionView().tint(.teal) }
    }
}

struct CompanionView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.horizontalSizeClass) private var width
    @State private var pairing: Pairing?
    @State private var snapshot: CompanionSnapshot?
    @State private var notice: String?

    private var activePairing: Pairing? { scenePhase == .active ? pairing : nil }

    var body: some View {
        Group {
            if width == .regular {
                NavigationSplitView {
                    List { connection }
                        .navigationTitle("Eye of Zomm")
                } detail: {
                    List { dashboard }
                        .navigationTitle("Live session")
                }
                .navigationSplitViewStyle(.balanced)
            } else {
                NavigationStack {
                    List {
                        connection
                        dashboard
                    }
                    .navigationTitle("Eye of Zomm")
                }
            }
        }
        .task(id: activePairing) {
            guard let selected = activePairing else { return }
            await CompanionClient(pairing: selected).poll { result in
                guard activePairing == selected, !Task.isCancelled else { return }
                switch result {
                case .success(let value):
                    snapshot = value
                    notice = nil
                case .failure(let error):
                    snapshot = nil
                    notice = error is CompanionClient.Failure ? error.localizedDescription :
                        "Could not reach or verify the desktop. Check Wi-Fi, Local Network permission, and the pairing code."
                }
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { snapshot = nil }
        }
    }

    private var connection: some View {
        Section {
            if let pairing {
                LabeledContent("Desktop", value: pairing.host)
                Button("Disconnect", role: .destructive) {
                    self.pairing = nil
                    snapshot = nil
                    notice = nil
                }
            } else {
                PasteButton(payloadType: String.self) { codes in
                    guard let code = codes.first, let paired = Pairing(code) else {
                        notice = "That isn't an Eye of Zomm pairing code. Copy a new code from the desktop."
                        return
                    }
                    notice = nil
                    snapshot = nil
                    pairing = paired
                }
                .accessibilityLabel("Paste pairing code")
            }
            if let notice { Text(notice).foregroundStyle(.secondary) }
        } header: {
            Text("Companion Connect")
        } footer: {
            Text("On the same private network, open Eye of Zomm → Settings → Game setup → Companion Connect. Start sharing and transfer the pairing code privately.")
        }
    }

    @ViewBuilder private var dashboard: some View {
        if let snapshot, snapshot.following {
            Section("Location") {
                LabeledContent("Zone", value: snapshot.zone ?? "Not recorded")
                if let loc = snapshot.location {
                    LabeledContent("Last /loc") {
                        let position = [loc.y, loc.x, loc.z].map { $0.formatted(.number.precision(.fractionLength(2))) }
                        Text(position.joined(separator: ", ")).monospacedDigit()
                    }
                }
            }
            Section("Session totals") {
                LabeledContent("Damage dealt", value: snapshot.damage?.formatted() ?? "Not available")
                LabeledContent("Personal kills", value: snapshot.kills?.formatted() ?? "Not available")
                LabeledContent("Loot recorded", value: snapshot.loot?.formatted() ?? "Not available")
            }
        } else {
            Section("Live session") {
                if let snapshot, !snapshot.following {
                    Label("Desktop is waiting for a log", systemImage: "doc.text.magnifyingglass")
                } else if pairing != nil && notice == nil {
                    ProgressView("Connecting to desktop…")
                } else {
                    Label("No live session", systemImage: "desktopcomputer")
                }
            }
        }
    }
}
