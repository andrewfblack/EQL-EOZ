import EOZCore
import SwiftUI

@main
struct EyeOfZommApp: App {
    var body: some Scene {
        WindowGroup { WorkspaceView().tint(.teal) }
    }
}

private struct WorkspaceView: View {
    enum Pane: String, CaseIterable {
        case explore = "Explore", logs = "Logs", live = "Live"
        var icon: String {
            switch self {
            case .explore: "books.vertical"
            case .logs: "doc.text"
            case .live: "desktopcomputer"
            }
        }
    }

    @Environment(\.horizontalSizeClass) private var width
    @State private var selection: Pane? = .explore
    @State private var catalog: Catalog?
    @State private var importedLog = ImportedLog()
    @State private var connection = ConnectionState()

    var body: some View {
        if width == .regular {
            NavigationSplitView {
                List(Pane.allCases, id: \.self, selection: $selection) { pane in
                    NavigationLink(value: pane) { Label(pane.rawValue, systemImage: pane.icon) }
                }
                .navigationTitle("Eye of Zomm")
            } detail: {
                page(selection ?? .explore).id(selection)
            }
        } else {
            TabView(selection: $selection) {
                ForEach(Pane.allCases, id: \.self) { pane in
                    page(pane)
                        .tabItem { Label(pane.rawValue, systemImage: pane.icon) }
                        .tag(Optional(pane))
                }
            }
        }
    }

    private func page(_ pane: Pane) -> some View {
        NavigationStack {
            switch pane {
            case .explore: CatalogView(catalog: $catalog)
            case .logs: LogView(model: importedLog)
            case .live: CompanionView(state: connection)
            }
        }
    }
}

@MainActor @Observable
private final class ConnectionState {
    var pairing: Pairing?
    var snapshot: CompanionSnapshot?
    var notice: String?
}

private struct CompanionView: View {
    @Environment(\.scenePhase) private var scenePhase
    let state: ConnectionState

    private var activePairing: Pairing? { scenePhase == .active ? state.pairing : nil }

    var body: some View {
        List {
            connection
            dashboard
        }
        .navigationTitle("Live session")
        .task(id: activePairing) {
            guard let selected = activePairing else { return }
            await CompanionClient(pairing: selected).poll { result in
                guard activePairing == selected, !Task.isCancelled else { return }
                switch result {
                case .success(let value):
                    state.snapshot = value
                    state.notice = nil
                case .failure(let error):
                    state.snapshot = nil
                    state.notice = error is CompanionClient.Failure ? error.localizedDescription :
                        "Could not reach or verify the desktop. Check Wi-Fi, Local Network permission, and the pairing code."
                }
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { state.snapshot = nil }
        }
        .onDisappear { state.snapshot = nil }
    }

    private var connection: some View {
        Section {
            if let pairing = state.pairing {
                LabeledContent("Desktop", value: pairing.host)
                Button("Disconnect", role: .destructive) {
                    state.pairing = nil
                    state.snapshot = nil
                    state.notice = nil
                }
            } else {
                PasteButton(payloadType: String.self) { codes in
                    guard let code = codes.first, let paired = Pairing(code) else {
                        state.notice = "That isn't an Eye of Zomm pairing code. Copy a new code from the desktop."
                        return
                    }
                    state.notice = nil
                    state.snapshot = nil
                    state.pairing = paired
                }
                .accessibilityLabel("Paste pairing code")
            }
            if let notice = state.notice { Text(notice).foregroundStyle(.secondary) }
        } header: {
            Text("Companion Connect")
        } footer: {
            Text("On the same private network, open Eye of Zomm → Settings → Game setup → Companion Connect. Start sharing and transfer the pairing code privately.")
        }
    }

    @ViewBuilder private var dashboard: some View {
        if let snapshot = state.snapshot, snapshot.following {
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
                if let snapshot = state.snapshot, !snapshot.following {
                    Label("Desktop is waiting for a log", systemImage: "doc.text.magnifyingglass")
                } else if state.pairing != nil && state.notice == nil {
                    ProgressView("Connecting to desktop…")
                } else {
                    Label("No live session", systemImage: "desktopcomputer")
                }
            }
        }
    }
}
