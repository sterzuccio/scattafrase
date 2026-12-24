// "Data management" window: backups and restore without a terminal. It only drives the supervisor commands
// backups, backup-create, backup-verify and restore-backup (the existing archive tools); it holds no data logic.
import Cocoa
import UniformTypeIdentifiers

struct BackupItem {
    var id: String
    var valid: Bool
    var reason: String
    var appVersion: String
    var schemaVersion: String
    var createdAt: String
    var error: String
}

func events(from output: String) -> [[String: Any]] {
    output.split(separator: "\n").compactMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
}

func formattedDate(_ iso: String) -> String {
    let parser = ISO8601DateFormatter()
    parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard let date = parser.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return iso }
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: language.code)
    formatter.dateStyle = .medium
    formatter.timeStyle = .short
    return formatter.string(from: date)
}

final class DataManager: NSObject, NSTableViewDataSource, NSTableViewDelegate {
    unowned let app: AppDelegate
    var window: NSWindow?
    let table = NSTableView()
    let status = NSTextField(wrappingLabelWithString: "")
    let intro = NSTextField(wrappingLabelWithString: "")
    var items: [BackupItem] = []
    var folder = ""
    var buttons: [String: PillButton] = [:]
    var busy = false {
        didSet { for id in ["create", "verify", "restore", "choose"] { buttons[id]?.isEnabled = !busy } }
    }

    init(app: AppDelegate) { self.app = app }

    // MARK: window

    func show() {
        if window == nil { build() }
        retitle()
        refresh()
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func build() {
        let win = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 640, height: 480), styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        win.backgroundColor = cBackground
        win.appearance = NSAppearance(named: .darkAqua)
        win.isReleasedWhenClosed = false
        win.minSize = NSSize(width: 560, height: 400)
        win.center()
        intro.font = NSFont.systemFont(ofSize: 13); intro.textColor = cTextSecondary
        status.font = NSFont.systemFont(ofSize: 13, weight: .semibold); status.textColor = cCyan
        for (id, key) in [("date", "data.col.date"), ("kind", "data.col.kind"), ("version", "data.col.version"), ("state", "data.col.state")] {
            let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier(id))
            column.title = t(key); column.width = id == "date" ? 190 : id == "kind" ? 170 : 110
            table.addTableColumn(column)
        }
        table.dataSource = self; table.delegate = self
        table.backgroundColor = cSurface; table.usesAlternatingRowBackgroundColors = false
        table.setAccessibilityLabel(t("data.title"))
        let scroll = NSScrollView(); scroll.documentView = table; scroll.hasVerticalScroller = true
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.heightAnchor.constraint(greaterThanOrEqualToConstant: 180).isActive = true
        func make(_ id: String, _ action: Selector) -> PillButton {
            let b = PillButton(title: "", prominent: id == "create", target: self, action: action)
            buttons[id] = b
            return b
        }
        let row1 = NSStackView(views: [make("create", #selector(create)), make("verify", #selector(verify)), make("restore", #selector(restore)), make("choose", #selector(choose))])
        let row2 = NSStackView(views: [make("showBackups", #selector(showBackups)), make("showData", #selector(showData)), make("close", #selector(close))])
        for row in [row1, row2] { row.distribution = .fillEqually; row.spacing = 8 }
        let stack = NSStackView(views: [intro, scroll, status, row1, row2])
        stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        let content = NSView(); content.addSubview(stack)
        content.wantsLayer = true; content.layer?.backgroundColor = cBackground.cgColor
        win.contentView = content
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 24), stack.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -24),
            stack.topAnchor.constraint(equalTo: content.topAnchor, constant: 24), stack.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -20),
            scroll.widthAnchor.constraint(equalTo: stack.widthAnchor), row1.widthAnchor.constraint(equalTo: stack.widthAnchor), row2.widthAnchor.constraint(equalTo: stack.widthAnchor)
        ])
        window = win
    }

    func retitle() {
        window?.title = t("data.title")
        intro.stringValue = t("data.intro")
        for (id, key) in [("create", "data.create"), ("verify", "data.verify"), ("restore", "data.restore"), ("choose", "data.choose"), ("showBackups", "data.showBackups"), ("showData", "data.showData"), ("close", "data.close")] { buttons[id]?.setLabel(t(key)) }
        for (column, key) in zip(table.tableColumns, ["data.col.date", "data.col.kind", "data.col.version", "data.col.state"]) { column.title = t(key) }
        table.reloadData()
    }

    // MARK: data

    func refresh(completion: (() -> Void)? = nil) {
        app.supervisor.run(["backups"]) { [weak self] _, output in
            guard let self = self else { return }
            self.items = []
            for event in events(from: output) where event["event"] as? String == "backups" {
                self.folder = event["folder"] as? String ?? ""
                for raw in event["items"] as? [[String: Any]] ?? [] {
                    self.items.append(BackupItem(id: raw["id"] as? String ?? "", valid: raw["valid"] as? Bool ?? false, reason: raw["reason"] as? String ?? "", appVersion: raw["appVersion"] as? String ?? "", schemaVersion: raw["schemaVersion"].map { "\($0)" } ?? "", createdAt: raw["createdAt"] as? String ?? "", error: raw["error"] as? String ?? ""))
                }
            }
            self.table.reloadData()
            self.status.stringValue = self.items.isEmpty ? t("data.empty") : ""
            completion?()
        }
    }

    func numberOfRows(in tableView: NSTableView) -> Int { items.count }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        let item = items[row]
        let text: String
        switch tableColumn?.identifier.rawValue ?? "" {
        case "date": text = formattedDate(item.createdAt.isEmpty ? item.id : item.createdAt)
        case "kind": text = strings["data.kind.\(item.reason)"] != nil ? t("data.kind.\(item.reason)") : item.reason
        case "version": text = item.appVersion.isEmpty ? "–" : item.appVersion
        default: text = item.valid ? t("data.ok") : t("data.bad")
        }
        let field = NSTextField(labelWithString: text)
        field.textColor = item.valid || tableColumn?.identifier.rawValue != "state" ? cText : cDanger
        field.lineBreakMode = .byTruncatingTail
        field.setAccessibilityLabel(text)
        return field
    }

    var selected: BackupItem? { table.selectedRow >= 0 && table.selectedRow < items.count ? items[table.selectedRow] : nil }

    // MARK: actions (each takes an optional completion so that the test driver can chain them)

    @objc func create() { createBackup(completion: nil) }
    func createBackup(completion: (() -> Void)?) {
        status.stringValue = "…"
        app.supervisor.run(["backup-create"]) { [weak self] code, output in
            guard let self = self else { return }
            if code == 0 { self.status.stringValue = t("data.created") } else { self.status.stringValue = self.message(for: output) }
            self.refresh(completion: completion)
        }
    }

    @objc func verify() { verifySelected(completion: nil) }
    func verifySelected(archive: String? = nil, completion: (() -> Void)?) {
        guard let args = target(archive) else { status.stringValue = t("data.select"); completion?(); return }
        app.supervisor.run(["backup-verify"] + args) { [weak self] code, output in
            guard let self = self else { return }
            if code == 0, let e = events(from: output).last(where: { $0["event"] as? String == "backup-verified" }) {
                self.status.stringValue = t("data.verified", "\(e["files"] ?? 0)", "\(e["schemaVersion"] ?? "?")", "\(e["appVersion"] ?? "?")")
            } else { self.status.stringValue = self.message(for: output) }
            completion?()
        }
    }

    @objc func restore() { restoreSelected(completion: nil) }
    @objc func choose() {
        if automationActive, let path = automationEnv["SCATTAFRASE_CHOOSE_FILE"] { restoreSelected(archive: path, completion: nil); return }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.gzip]; panel.canChooseDirectories = false; panel.allowsMultipleSelection = false
        if panel.runModal() == .OK, let url = panel.url { restoreSelected(archive: url.path, completion: nil) }
    }

    /// Verify first, then ask, then stop our server, restore, and start again whatever the outcome.
    func restoreSelected(archive: String? = nil, completion: (() -> Void)?) {
        if busy { completion?(); return }
        guard let args = target(archive) else { status.stringValue = t("data.select"); completion?(); return }
        if app.ready?.adopted == true { ask(t("err.in-use"), t("data.restore.shared")); completion?(); return }
        status.stringValue = t("status.verifying")
        app.supervisor.run(["backup-verify"] + args) { [weak self] code, output in
            guard let self = self else { return }
            guard code == 0, let e = events(from: output).last(where: { $0["event"] as? String == "backup-verified" }) else {
                self.status.stringValue = self.message(for: output)
                ask(self.status.stringValue)
                completion?(); return
            }
            var body = t("data.restore.body", formattedDate(e["createdAt"] as? String ?? ""))
            if self.app.playing { body += "\n\n" + t("data.restore.playing") }
            if ask(t("data.restore.title"), body, buttons: [t("quit.cancel"), t("data.restore.confirm")]) != 1 { self.status.stringValue = ""; completion?(); return }
            self.status.stringValue = t("status.restoring")
            self.busy = true
            self.app.beginRestore()
            self.app.supervisor.stop {
                self.app.supervisor.run(["restore-backup", "--yes"] + args) { code, output in
                    if code == 0 { self.status.stringValue = t("data.restore.done"); ask(t("data.restore.done")) } else {
                        self.status.stringValue = self.message(for: output)
                        ask(self.status.stringValue)
                    }
                    self.busy = false
                    self.app.endRestore()
                    self.refresh(completion: completion)
                }
            }
        }
    }

    @objc func showBackups() { if !folder.isEmpty { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: folder)]) } }
    @objc func showData() { if let dir = app.dataDirectory { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: dir)]) } }
    @objc func close() { window?.orderOut(nil) }

    private func target(_ archive: String?) -> [String]? {
        if let archive = archive { return ["--archive", archive] }
        guard let item = selected ?? (automationActive ? items.first : nil) else { return nil }
        return ["--id", item.id]
    }

    private func message(for output: String) -> String {
        for e in events(from: output).reversed() where e["event"] as? String == "error" {
            let code = e["code"] as? String ?? "unknown"
            return strings["err.\(code)"] != nil ? t("err.\(code)") : t("err.unknown")
        }
        return t("err.unknown")
    }
}
