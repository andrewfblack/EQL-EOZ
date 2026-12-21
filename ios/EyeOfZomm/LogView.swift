import EOZCore
import SwiftUI
import UniformTypeIdentifiers

@MainActor @Observable
final class ImportedLog {
    private(set) var fileName: String?
    private(set) var summary: LogSummary?
    private(set) var importing = false
    var error: String?
    private var worker: Task<LogSummary, Error>?
    private var requestID = UUID()

    func open(_ url: URL) {
        worker?.cancel()
        let id = UUID()
        requestID = id
        importing = true
        error = nil
        let job = Task.detached(priority: .userInitiated) { try Self.read(url) }
        worker = job
        Task {
            let result = await job.result
            guard requestID == id else { return }
            importing = false
            worker = nil
            switch result {
            case .success(let value):
                fileName = url.lastPathComponent
                summary = value
            case .failure(let failure):
                error = (failure as? LogImport.Failure)?.localizedDescription ?? "Could not read the selected file. Check that it’s available in Files and try again."
            }
        }
    }

    func clear() {
        requestID = UUID()
        worker?.cancel()
        worker = nil
        importing = false
        summary = nil
        fileName = nil
        error = nil
    }

    nonisolated private static func read(_ url: URL) throws -> LogSummary {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        var coordinationError: NSError?
        var summary: Result<LogSummary, Error>?
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordinationError) { availableURL in
            summary = Result { try LogImport.read(availableURL) }
        }
        if let coordinationError { throw coordinationError }
        guard let summary else { throw CocoaError(.fileReadUnknown) }
        return try summary.get()
    }
}

struct LogView: View {
    let model: ImportedLog
    @State private var showingFiles = false

    var body: some View {
        List {
            Section {
                Button { showingFiles = true } label: {
                    Label(model.summary == nil ? "Import from Files" : "Choose another log", systemImage: "folder")
                }
                .disabled(model.importing)
                if model.importing { ProgressView("Reading log…") }
                if let file = model.fileName { LabeledContent("Imported file", value: file) }
                if let error = model.error { Text(error).foregroundStyle(.secondary) }
                if model.importing || model.summary != nil {
                    Button(model.importing ? "Cancel and clear" : "Clear imported log", role: .destructive) { model.clear() }
                }
            } header: {
                Text("Import a game log")
            } footer: {
                Text("Choose an EverQuest text log up to 25 MiB. The app reads it once and does not copy, upload, or save it.")
            }
            if let summary = model.summary { sections(summary) }
        }
        .navigationTitle("Logs")
        .fileImporter(isPresented: $showingFiles, allowedContentTypes: [.plainText]) { result in
            switch result {
            case .success(let url): model.open(url)
            case .failure: model.error = "Could not open the selected file from Files."
            }
        }
    }

    @ViewBuilder private func sections(_ summary: LogSummary) -> some View {
        Section {
            LabeledContent("Last zone", value: summary.zone ?? "Not recorded")
            if let location = summary.location {
                LabeledContent("Last /loc (Y, X, Z)", value: [location.y, location.x, location.z].map { $0.formatted(.number.precision(.fractionLength(2))) }.joined(separator: ", "))
            }
            LabeledContent("Damage dealt", value: summary.damage.formatted())
            LabeledContent("Personal kills", value: summary.kills.formatted())
            LabeledContent("Loot entries", value: summary.totalDrops.formatted())
        } header: {
            Text("Imported summary")
        } footer: {
            Text("Counts only supported lines from this file, not a live session or the full desktop combat parse.")
        }
        if !summary.targets.isEmpty {
            Section("Top targets by damage") {
                ForEach(summary.targets.prefix(30)) { target in
                    LabeledContent(target.name, value: target.damage.formatted())
                }
            }
        }
        if !summary.drops.isEmpty {
            Section("Recent loot") {
                ForEach(summary.drops) { drop in
                    VStack(alignment: .leading) {
                        Text(drop.item)
                        let context = [drop.source, drop.zone].compactMap { $0 }.joined(separator: " · ")
                        if !context.isEmpty { Text(context).font(.subheadline).foregroundStyle(.secondary) }
                    }
                }
            }
        }
    }
}
