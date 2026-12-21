import EOZCore
import SwiftUI

struct CatalogView: View {
    @Binding var catalog: Catalog?
    @State private var failed = false

    var body: some View {
        Group {
            if let catalog {
                CatalogBrowser(catalog: catalog)
            } else if failed {
                ContentUnavailableView("Catalog unavailable", systemImage: "books.vertical", description: Text("This build could not open its bundled wiki catalog."))
            } else {
                ProgressView("Opening the offline catalog…")
            }
        }
        .navigationTitle("Explore")
        .task {
            guard catalog == nil, !failed else { return }
            guard let url = Bundle.main.url(forResource: "catalog", withExtension: "json") else { failed = true; return }
            let load = Task.detached(priority: .userInitiated) { try Catalog(data: Data(contentsOf: url)) }
            do {
                let loaded = try await load.value
                if !Task.isCancelled { catalog = loaded }
            } catch {
                if !Task.isCancelled { failed = true }
            }
        }
    }
}

private struct CatalogBrowser: View {
    private struct Search: Equatable {
        var kind: Catalog.Kind = .zones
        var query = ""
        var pages = 1
    }

    let catalog: Catalog
    @State private var search = Search()
    @State private var applied: Search?
    @State private var results: [Catalog.Entry] = []
    @State private var hasMore = false

    var body: some View {
        List {
            Section {
                Picker("Catalog", selection: $search.kind) {
                    ForEach(Catalog.Kind.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                .listRowSeparator(.hidden)
            } footer: {
                if catalog.metadata.sample == true {
                    Label("Sample data. Build with the public catalog for the full index.", systemImage: "info.circle")
                } else {
                    Text("Offline EQLWiki catalog · \(catalog.metadata.currentEra ?? "Era not specified")")
                }
            }
            if let applied, applied.kind == search.kind, applied.query == search.query {
                if results.isEmpty {
                    ContentUnavailableView("No matches", systemImage: "magnifyingglass", description: Text("Try a different name or search term."))
                } else {
                    ForEach(results, id: \.self) { entry in
                        NavigationLink(value: entry) { EntryLabel(entry: entry) }
                    }
                    if hasMore { Button("Show more") { search.pages += 1 } }
                }
            } else {
                ProgressView("Searching…")
            }
        }
        .searchable(text: $search.query, prompt: "Search the offline catalog")
        .onChange(of: search.kind) { _, _ in search.pages = 1 }
        .onChange(of: search.query) { _, _ in search.pages = 1 }
        .task(id: search) { [requested = search] in
            if !requested.query.isEmpty, requested.pages == 1 {
                do { try await Task.sleep(for: .milliseconds(120)) } catch { return }
            }
            let matches = await Task.detached(priority: .userInitiated) { [catalog] in
                catalog.search(requested.kind, query: requested.query, limit: requested.pages * 60)
            }.value
            guard !Task.isCancelled else { return }
            results = matches.entries
            hasMore = matches.hasMore
            applied = requested
        }
        .navigationDestination(for: Catalog.Entry.self) { entry in
            CatalogDetail(entry: entry, catalog: catalog)
        }
    }
}

private struct EntryLabel: View {
    let entry: Catalog.Entry

    var body: some View {
        switch entry {
        case .zone(let zone): Label(zone.name, systemImage: "map")
        case .npc(let npc):
            VStack(alignment: .leading) {
                Text(npc.name)
                Text((npc.zone.isEmpty ? "Zone not specified" : npc.zone) + (npc.isRaid ? " · Raid" : ""))
                    .font(.subheadline).foregroundStyle(.secondary)
            }
        case .item(let item):
            VStack(alignment: .leading) {
                Text(item.name)
                if let slots = item.slots, !slots.isEmpty {
                    Text(slots.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
                }
            }
        }
    }
}

private struct CatalogDetail: View {
    let entry: Catalog.Entry
    let catalog: Catalog

    var body: some View {
        List {
            switch entry {
            case .zone(let zone): zoneSections(zone)
            case .npc(let npc): npcSections(npc)
            case .item(let item): itemSections(item)
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }

    private var title: String {
        switch entry {
        case .zone(let zone): zone.name
        case .npc(let npc): npc.name
        case .item(let item): item.name
        }
    }

    @ViewBuilder private func zoneSections(_ zone: CatalogPack.Zone) -> some View {
        wiki(zone.wikiTitle ?? zone.name)
        Section("NPCs") {
            let npcs = catalog.npcs(in: zone)
            if npcs.isEmpty { Text("No NPCs in this snapshot.").foregroundStyle(.secondary) }
            ForEach(npcs, id: \.self) { npc in
                NavigationLink(value: Catalog.Entry.npc(npc)) { EntryLabel(entry: .npc(npc)) }
            }
        }
    }

    @ViewBuilder private func npcSections(_ npc: CatalogPack.NPC) -> some View {
        Section("Details") {
            LabeledContent("Zone", value: npc.zone.isEmpty ? "Not specified" : npc.zone)
            if npc.isRaid { Label("Raid NPC", systemImage: "shield") }
            if let era = npc.era { LabeledContent("Era", value: era) }
            if let level = npc.levelMin ?? npc.levelMax {
                let maximum = npc.levelMax ?? level
                LabeledContent("Level", value: level == maximum ? level.formatted() : "\(level.formatted())–\(maximum.formatted())")
            }
            if let position = npc.loc, (2...3).contains(position.count), position.allSatisfy(\.isFinite) {
                LabeledContent("Wiki location (Y, X, Z)", value: position.map { $0.formatted() }.joined(separator: ", "))
            }
            wiki(npc.wikiTitle ?? npc.name)
        }
        Section("Wiki-listed loot") {
            let items = catalog.authoredLoot(for: npc)
            if items.isEmpty { Text("No scoped item records in this snapshot.").foregroundStyle(.secondary) }
            ForEach(items, id: \.self) { item in
                NavigationLink(value: Catalog.Entry.item(item)) { Text(item.name) }
            }
        }
        if let spells = npc.spellLoot, !spells.isEmpty {
            Section("Wiki-listed spell scrolls") {
                ForEach(spells, id: \.self) { spell in wiki(spell, label: spell) }
            }
        }
        ForEach(catalog.reportedLoot(for: npc), id: \.self) { scope in
            Section {
                ForEach(scope.items, id: \.self) { row in
                    LabeledContent(row.item, value: row.reports.formatted())
                }
            } header: {
                Text(["Reported loot", scope.difficulty].compactMap { $0 }.joined(separator: " · "))
            } footer: {
                Text("Counts are loot reports, not drop chances.")
            }
        }
    }

    @ViewBuilder private func itemSections(_ item: CatalogPack.Item) -> some View {
        Section("Item") {
            if let era = item.era { LabeledContent("Era", value: era) }
            if let slots = item.slots, !slots.isEmpty { LabeledContent("Slots", value: slots.joined(separator: ", ")) }
            if let classes = item.classes, !classes.isEmpty { LabeledContent("Classes", value: classes.joined(separator: ", ")) }
            wiki(item.wikiTitle ?? item.name)
        }
        Section("Base stats") {
            if let lines = item.displayLines, !lines.isEmpty {
                ForEach(Array(lines.enumerated()), id: \.offset) { entry in Text(entry.element) }
            } else if let stats = item.stats, !stats.isEmpty {
                ForEach(stats.keys.sorted(), id: \.self) { key in LabeledContent(key, value: stats[key]?.formatted() ?? "—") }
            } else { Text("No stats in this snapshot.").foregroundStyle(.secondary) }
        }
        if let sources = item.dropSources, !sources.isEmpty {
            Section("Wiki-listed sources") {
                ForEach(Array(sources.enumerated()), id: \.offset) { entry in
                    let source = entry.element
                    VStack(alignment: .leading) {
                        Text(source.name)
                        let zone = source.zone.flatMap { $0.isEmpty ? nil : $0 } ?? "Zone not specified"
                        Text(zone + (source.isRaid ? " · Raid" : ""))
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                }
            }
        }
    }

    @ViewBuilder private func wiki(_ title: String, label: String = "Open on EQLWiki") -> some View {
        if let url = Catalog.wikiURL(for: title) { Link(label, destination: url) }
    }
}
