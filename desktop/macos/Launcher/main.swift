// ScattaFrase desktop launcher for macOS (Apple Silicon). A thin native shell: it starts the existing
// production server through the supervisor (bootstrap/scripts/desktop-cli.mjs, run with the embedded
// Node.js), shows its state, and opens the game in the browser of the system. No game logic, no
// second server, no telemetry, no network access of its own.
//
// Test-only environment: SCATTAFRASE_DATA_DIR, PORT, HOST (passed to the supervisor); SCATTAFRASE_LANG;
// SCATTAFRASE_OPEN_LOG=<file> records the URLs instead of opening them; SCATTAFRASE_ALERT_ANSWERS / _ALERT_LOG
// script the dialogs; SCATTAFRASE_SELFTEST=<file> writes a JSON report once ready and quits;
// SCATTAFRASE_SCRIPT=<file> runs launcher commands (see AppDelegate.runScript) and quits.
import Cocoa
import CoreImage

let processStart = Date()
signal(SIGPIPE, SIG_IGN) // a write to a supervisor that has just exited must never kill the launcher

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let supervisor = Supervisor()
    lazy var dataManager = DataManager(app: self)
    var window: NSWindow!
    var phase: Phase = .starting
    var ready: Ready?
    var network = Network()
    var resumable = false
    var playing = false
    var importAvailable = false
    var portNote: String?
    var changedNote: String?
    var lastErrorCode = "unknown"
    var lastErrorDetail = ""
    var quitting = false
    var restoring = false
    var timings: [String: Double] = [:]

    // Controls
    let statusDot = NSView()
    let statusLabel = NSTextField(labelWithString: "")
    let spinner = NSProgressIndicator()
    let noteLabel = NSTextField(wrappingLabelWithString: "")
    var primary: PillButton!, board: PillButton!, content: PillButton!
    var retry: PillButton!, copyAddress: PillButton!, dataButton: PillButton!, more: PillButton!, helpButton: PillButton!, quit: PillButton!
    let segment = NSSegmentedControl(labels: ["", ""], trackingMode: .selectOne, target: nil, action: nil)
    let netTitle = NSTextField(wrappingLabelWithString: "")
    let addressField = NSTextField(labelWithString: "")
    let qrView = NSImageView()
    let networkLabel = NSTextField(labelWithString: "")
    let networkPopup = NSPopUpButton(frame: .zero, pullsDown: false)
    let hintLabel = NSTextField(wrappingLabelWithString: "")
    let versionLabel = NSTextField(labelWithString: "")
    let netBox = NSStackView(), networkRow = NSStackView(), mainActions = NSStackView(), boardRow = NSStackView()
    var dataDirectory: String? { ready?.dataDir }

    func mark(_ name: String) { timings[name] = Date().timeIntervalSince(processStart) * 1000 }

    func applicationDidFinishLaunching(_ notification: Notification) {
        mark("launched")
        NSApp.setActivationPolicy(.regular)
        buildMenu()
        buildWindow()
        supervisor.onEvent = { [weak self] in self?.handle($0) }
        supervisor.onExit = { [weak self] code in self?.supervisorExited(code) }
        render()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        mark("windowShown")
        begin()
    }

    // First run: look for data of the source distribution (read only), offer a copy; then serve.
    func begin() {
        phase = .starting
        render()
        let skipDetect = (!isAutomated && UserDefaults.standard.bool(forKey: "importDeclined")) || ProcessInfo.processInfo.environment["SCATTAFRASE_DATA_DIR"] != nil
        if skipDetect { supervisor.start(); return }
        supervisor.run(["detect-source"]) { [weak self] _, output in
            guard let self = self else { return }
            var offer = false, blocked = false
            for obj in events(from: output) where obj["event"] as? String == "source" {
                let found = obj["found"] as? Bool ?? false, desktop = obj["desktopHasData"] as? Bool ?? true
                let same = obj["sameFolder"] as? Bool ?? false, lock = obj["lockActive"] as? Bool ?? false
                self.importAvailable = found && !same && !desktop
                offer = found && !desktop && !same && !lock
                // A server of the source distribution is running: the desktop must not start an empty folder under it.
                blocked = found && !desktop && !same && lock
            }
            if blocked {
                self.lastErrorCode = "in-use"; self.lastErrorDetail = ""
                self.phase = .failed("in-use", ""); self.render()
            } else if offer { self.askImport() } else { self.supervisor.start() }
        }
    }

    func askImport() {
        if ask(t("import.title"), t("import.body"), buttons: [t("import.yes"), t("import.no")]) == 0 { runImport { self.supervisor.start() } } else {
            remember(true, forKey: "importDeclined")
            supervisor.start()
        }
    }

    func runImport(then next: @escaping () -> Void) {
        supervisor.run(["import-source"]) { [weak self] status, output in
            guard let self = self else { return }
            if status != 0 { self.show(errorFrom: output); return }
            next()
        }
    }

    func show(errorFrom output: String) {
        var code = "unknown", detail = ""
        for obj in events(from: output) where obj["event"] as? String == "error" { code = obj["code"] as? String ?? "unknown"; detail = obj["detail"] as? String ?? "" }
        lastErrorCode = code; lastErrorDetail = detail
        phase = .failed(code, detail)
        render()
    }

    func beginRestore() { restoring = true; phase = .restoring; ready = nil; render() }
    func endRestore() { restoring = false; begin() }

    // MARK: Events

    func handle(_ event: [String: Any]) {
        switch event["event"] as? String ?? "" {
        case "phase":
            switch event["phase"] as? String ?? "" {
            case "prepare": phase = .preparing
            case "migrate": phase = .migrating
            default: phase = .starting
            }
        case "ready":
            ready = Ready(adopted: event["adopted"] as? Bool ?? false, port: event["port"] as? Int ?? 0, version: event["version"] as? String ?? "", dataDir: event["dataDir"] as? String ?? "")
            network = Network(event: event)
            phase = .ready
            mark("ready")
            maybeAutomate()
        case "network":
            let previous = network.joinURL
            network = Network(event: event)
            if case .ready = phase, !previous.isEmpty || !network.joinURL.isEmpty, previous != network.joinURL {
                changedNote = t("net.changed")
                DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in self?.changedNote = nil; self?.render() }
            }
        case "game":
            resumable = event["resumable"] as? Bool ?? false
            playing = event["playing"] as? Bool ?? false
        case "warning":
            if (event["code"] as? String) == "port-moved" { portNote = t("port.moved", String(event["from"] as? Int ?? 0), String(event["to"] as? Int ?? 0)) }
        case "error":
            let code = event["code"] as? String ?? "unknown"
            lastErrorCode = code; lastErrorDetail = event["detail"] as? String ?? ""
            phase = .failed(code, lastErrorDetail)
            maybeAutomate()
        case "stopped":
            if !quitting && !restoring { if case .failed = phase {} else { phase = .stopped } }
        default: break
        }
        render()
    }

    func supervisorExited(_ code: Int32) {
        if quitting || restoring { return }
        if case .failed = phase { return }
        if case .ready = phase { phase = .failed("server-exited", ""); lastErrorCode = "server-exited" } else if case .stopped = phase {} else { phase = .failed(lastErrorCode == "unknown" ? "server-exited" : lastErrorCode, lastErrorDetail) }
        ready = nil
        render()
    }

    // MARK: Actions

    func base() -> String { "http://localhost:\(ready?.port ?? 3000)" }
    /// The Host page continues the game of this browser if there is one and offers "create" otherwise: one entry, two labels.
    @objc func actPrimary() { openURL(URL(string: base() + "/host")!) }
    @objc func actBoard() { openURL(URL(string: base() + "/board")!) }
    @objc func actContent() { openURL(URL(string: base() + "/contenuti")!) }
    @objc func actData() { dataManager.show() }
    @objc func actSegment() { render() }
    @objc func actCopyAddress() {
        let url = segment.selectedSegment == 1 ? network.hostURL : network.joinURL
        guard !url.isEmpty else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(url, forType: .string)
    }
    @objc func actRetry() {
        // A failed start may not have finished exiting yet: wait for it, then begin again.
        if supervisor.running { supervisor.stop { [weak self] in self?.begin() } } else { begin() }
    }
    @objc func actQuit() { NSApp.terminate(nil) }
    @objc func actHelp() { ask(t("help.title"), t("help.body")) }
    @objc func actNetwork() { chooseNetwork(networkPopup.selectedItem?.representedObject as? String ?? "auto") }
    func chooseNetwork(_ name: String) { supervisor.send(["cmd": "select-network", "interface": name]) }

    @objc func actMore(_ sender: NSButton) {
        let menu = NSMenu()
        menu.addItem(withTitle: t("more.diag"), action: #selector(actDiag), keyEquivalent: "").target = self
        if importAvailable { menu.addItem(withTitle: t("more.import"), action: #selector(actImportLater), keyEquivalent: "").target = self }
        menu.addItem(.separator())
        let langItem = NSMenuItem(title: t("more.language"), action: nil, keyEquivalent: "")
        let sub = NSMenu()
        for lang in Lang.allCases {
            let item = NSMenuItem(title: lang.nativeName, action: #selector(actLanguage(_:)), keyEquivalent: "")
            item.target = self; item.tag = lang.rawValue; item.state = lang == language ? .on : .off
            sub.addItem(item)
        }
        langItem.submenu = sub
        menu.addItem(langItem)
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: sender.bounds.height + 4), in: sender)
    }
    @objc func actLanguage(_ item: NSMenuItem) { setLanguage(Lang(rawValue: item.tag) ?? .en) }
    func setLanguage(_ lang: Lang) {
        language = lang
        remember(language.code, forKey: "language")
        buildMenu(); relabel(); dataManager.retitle(); render()
    }
    @objc func actDiag() {
        supervisor.run(["diagnostics"]) { status, output in
            if status == 0 && !output.isEmpty {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(output, forType: .string)
                ask(t("diag.copied"))
            } else { ask(t("err.unknown")) }
        }
    }
    @objc func actImportLater() {
        // Only offered while the desktop folder holds no data, i.e. before anything ran on it: stop, copy, start again.
        supervisor.stop { [weak self] in
            self?.runImport { [weak self] in
                ask(t("import.done"))
                self?.begin()
            }
        }
    }

    // MARK: Window and application life cycle

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        // Closing the window never stops the game: the server keeps running until the user quits.
        sender.orderOut(nil)
        return false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if quitting { return .terminateNow }
        let adopted = ready?.adopted ?? false
        let selfTesting = ProcessInfo.processInfo.environment["SCATTAFRASE_SELFTEST"] != nil
        if restoring {
            window.makeKeyAndOrderFront(nil)
            ask(t("status.restoring")) // a restore must not be cut short: the user is told and the quit is cancelled
            return .terminateCancel
        }
        if playing && !adopted && !selfTesting {
            window.makeKeyAndOrderFront(nil)
            if ask(t("quit.title"), t("quit.body"), buttons: [t("quit.cancel"), t("quit.confirm")]) != 1 { return .terminateCancel }
        } else if adopted && !selfTesting {
            if ask(t("quit.attached"), "", buttons: [t("btn.quit"), t("quit.cancel")]) != 0 { return .terminateCancel }
        }
        quitting = true
        phase = .stopped
        render()
        if !supervisor.running { return .terminateNow }
        // AppKit's wait-for-reply mode does not run the main dispatch queue, so the stop is awaited here while pumping the run loop.
        supervisor.stop { }
        let limit = Date(timeIntervalSinceNow: 30)
        while !supervisor.processExited && Date() < limit { RunLoop.current.run(mode: .default, before: Date(timeIntervalSinceNow: 0.05)) }
        return .terminateNow
    }

    func buildMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem(); main.addItem(appItem)
        let app = NSMenu()
        app.addItem(withTitle: "ScattaFrase", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: t("btn.quit"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = app
        let gameItem = NSMenuItem(); main.addItem(gameItem)
        let game = NSMenu(title: "ScattaFrase")
        for (title, action, key) in [(t("btn.newGame"), #selector(actPrimary), "n"), (t("btn.board"), #selector(actBoard), "b"), (t("btn.content"), #selector(actContent), "e"), (t("btn.data"), #selector(actData), "d")] {
            let item = game.addItem(withTitle: title, action: action, keyEquivalent: key); item.target = self
        }
        gameItem.submenu = game
        let editItem = NSMenuItem(); main.addItem(editItem)
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editItem.submenu = edit
        let helpItem = NSMenuItem(); main.addItem(helpItem)
        let help = NSMenu(title: t("btn.help"))
        help.addItem(withTitle: t("btn.help"), action: #selector(actHelp), keyEquivalent: "?").target = self
        helpItem.submenu = help
        NSApp.mainMenu = main
    }

    func label(_ field: NSTextField, size: CGFloat, weight: NSFont.Weight = .regular, color: NSColor = cText) {
        field.font = NSFont.systemFont(ofSize: size, weight: weight)
        field.textColor = color
        field.isSelectable = true
        field.drawsBackground = false
    }

    func buildWindow() {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 580, height: 720), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "ScattaFrase"
        window.minSize = NSSize(width: 480, height: 600)
        window.delegate = self
        window.backgroundColor = cBackground
        window.titlebarAppearsTransparent = true
        window.appearance = NSAppearance(named: .darkAqua)
        window.isReleasedWhenClosed = false
        window.center()
        if !isAutomated { window.setFrameAutosaveName("ScattaFrasePrincipale") }

        let wordmark = NSTextField(labelWithString: "ScattaFrase")
        wordmark.font = NSFont.systemFont(ofSize: 38, weight: .black)
        wordmark.textColor = cGold
        wordmark.setAccessibilityRole(.staticText)

        statusDot.wantsLayer = true
        statusDot.layer?.cornerRadius = 6
        statusDot.translatesAutoresizingMaskIntoConstraints = false
        statusDot.widthAnchor.constraint(equalToConstant: 12).isActive = true
        statusDot.heightAnchor.constraint(equalToConstant: 12).isActive = true
        statusDot.setAccessibilityElement(false)
        label(statusLabel, size: 15, weight: .semibold)
        spinner.style = .spinning; spinner.controlSize = .small; spinner.isIndeterminate = true
        spinner.setAccessibilityElement(false)
        let statusRow = NSStackView(views: [statusDot, statusLabel, spinner])
        statusRow.orientation = .horizontal; statusRow.spacing = 8; statusRow.alignment = .centerY

        label(noteLabel, size: 13, color: cTextSecondary)
        noteLabel.preferredMaxLayoutWidth = 500

        primary = PillButton(title: "", prominent: true, target: self, action: #selector(actPrimary))
        board = PillButton(title: "", prominent: false, target: self, action: #selector(actBoard))
        content = PillButton(title: "", prominent: false, target: self, action: #selector(actContent))
        retry = PillButton(title: "", prominent: true, target: self, action: #selector(actRetry))
        boardRow.setViews([board, content], in: .leading); boardRow.distribution = .fillEqually; boardRow.spacing = 10
        mainActions.orientation = .vertical; mainActions.spacing = 10; mainActions.alignment = .leading
        for view in [primary!, boardRow, retry!] { mainActions.addArrangedSubview(view); view.widthAnchor.constraint(equalTo: mainActions.widthAnchor).isActive = true }

        segment.target = self; segment.action = #selector(actSegment)
        segment.selectedSegment = 0; segment.segmentStyle = .rounded
        label(netTitle, size: 13, color: cTextSecondary)
        netTitle.preferredMaxLayoutWidth = 300
        addressField.font = NSFont.monospacedSystemFont(ofSize: 14, weight: .semibold)
        addressField.textColor = cCyan; addressField.isSelectable = true; addressField.lineBreakMode = .byTruncatingMiddle
        copyAddress = PillButton(title: "", prominent: false, target: self, action: #selector(actCopyAddress))
        qrView.imageScaling = .scaleProportionallyUpOrDown
        qrView.wantsLayer = true; qrView.layer?.backgroundColor = NSColor.white.cgColor; qrView.layer?.cornerRadius = 8
        qrView.translatesAutoresizingMaskIntoConstraints = false
        qrView.widthAnchor.constraint(equalToConstant: 132).isActive = true
        qrView.heightAnchor.constraint(equalToConstant: 132).isActive = true
        let textColumn = NSStackView(views: [netTitle, addressField, copyAddress]); textColumn.orientation = .vertical; textColumn.alignment = .leading; textColumn.spacing = 8
        netBox.orientation = .horizontal; netBox.spacing = 16; netBox.alignment = .top
        netBox.addArrangedSubview(qrView); netBox.addArrangedSubview(textColumn)

        label(networkLabel, size: 13, weight: .semibold, color: cTextSecondary)
        networkPopup.target = self; networkPopup.action = #selector(actNetwork)
        networkPopup.appearance = NSAppearance(named: .darkAqua)
        networkRow.orientation = .horizontal; networkRow.spacing = 10; networkRow.alignment = .centerY
        networkRow.addArrangedSubview(networkLabel); networkRow.addArrangedSubview(networkPopup)
        label(hintLabel, size: 12, color: cTextSecondary)
        hintLabel.preferredMaxLayoutWidth = 500

        dataButton = PillButton(title: "", prominent: false, target: self, action: #selector(actData))
        more = PillButton(title: "", prominent: false, target: self, action: #selector(actMore(_:)))
        helpButton = PillButton(title: "", prominent: false, target: self, action: #selector(actHelp))
        quit = PillButton(title: "", prominent: false, target: self, action: #selector(actQuit))
        quit.fill = hex(0x2A1420); quit.layer?.backgroundColor = quit.fill.cgColor
        let bottom = NSStackView(views: [dataButton, more, helpButton, quit]); bottom.orientation = .horizontal; bottom.distribution = .fillEqually; bottom.spacing = 8
        label(versionLabel, size: 11, color: cTextSecondary)

        let stack = NSStackView(views: [wordmark, statusRow, noteLabel, mainActions, segment, netBox, networkRow, hintLabel, bottom, versionLabel])
        stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 12
        stack.setCustomSpacing(4, after: wordmark)
        stack.setCustomSpacing(18, after: noteLabel)
        stack.setCustomSpacing(18, after: mainActions)
        stack.translatesAutoresizingMaskIntoConstraints = false
        let contentView = NSView(); contentView.addSubview(stack)
        contentView.wantsLayer = true
        contentView.layer?.backgroundColor = cBackground.cgColor
        window.contentView = contentView
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 32),
            stack.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -32),
            stack.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 32),
            bottom.widthAnchor.constraint(equalTo: stack.widthAnchor),
            mainActions.widthAnchor.constraint(equalTo: stack.widthAnchor)
        ])
        window.initialFirstResponder = primary
        primary.keyEquivalent = "\r" // Return starts the main action
        relabel()
    }

    func relabel() {
        primary.setLabel(resumable ? t("btn.resume") : t("btn.newGame"))
        board.setLabel(t("btn.board")); content.setLabel(t("btn.content")); retry.setLabel(t("btn.retry")); copyAddress.setLabel(t("net.copy"))
        dataButton.setLabel(t("btn.data")); more.setLabel(t("btn.more")); helpButton.setLabel(t("btn.help")); quit.setLabel(t("btn.quit"))
        segment.setLabel(t("seg.players"), forSegment: 0); segment.setLabel(t("seg.host"), forSegment: 1)
        segment.setAccessibilityLabel(t("a11y.segment"))
        segment.setAccessibilityRole(.radioGroup)
        qrView.setAccessibilityRole(.image)
        addressField.setAccessibilityRole(.staticText)
        networkPopup.setAccessibilityRole(.popUpButton)
        networkLabel.stringValue = t("net.label") + ":"
        networkPopup.setAccessibilityLabel(t("a11y.network"))
        addressField.setAccessibilityLabel(t("a11y.address"))
        window.setAccessibilityLabel("ScattaFrase")
        hintLabel.stringValue = t("net.hint")
        versionLabel.stringValue = t("exp.label")
    }

    func kindLabel(_ item: NetworkInterface) -> String {
        let base = strings["net.kind.\(item.kind)"] != nil ? t("net.kind.\(item.kind)") : item.kind
        return base
    }

    var popupKey = ""
    var qrKey = ""
    func rebuildNetworkPopup() {
        let key = "\(language.code)|\(network.preference)|" + network.interfaces.map { "\($0.name)=\($0.address)=\($0.kind)=\($0.selected)" }.joined(separator: ",")
        if key == popupKey { return }
        popupKey = key
        networkPopup.removeAllItems()
        let autoName = network.interfaces.first(where: { $0.selected && network.preference == "auto" }).map { " · \(kindLabel($0))" } ?? ""
        networkPopup.addItem(withTitle: t("net.auto") + autoName)
        networkPopup.lastItem?.representedObject = "auto"
        for item in network.interfaces {
            networkPopup.addItem(withTitle: "\(kindLabel(item)) · \(item.name) · \(item.address)")
            networkPopup.lastItem?.representedObject = item.name
        }
        if network.preference != "auto", let index = network.interfaces.firstIndex(where: { $0.name == network.preference }) { networkPopup.selectItem(at: index + 1) } else { networkPopup.selectItem(at: 0) }
    }

    // MARK: Render

    func render() {
        var dot = cWarning, text = t("status.starting"), busy = true
        var showActions = false, showRetry = false
        var note = portNote ?? ""
        switch phase {
        case .starting: dot = cWarning; text = t("status.starting")
        case .preparing: dot = cWarning; text = t("status.preparing")
        case .migrating: dot = cWarning; text = t("status.migrating")
        case .restoring: dot = cWarning; text = t("status.restoring")
        case .ready:
            dot = cSuccess; text = (ready?.adopted ?? false) ? t("status.attached") : t("status.ready"); busy = false; showActions = true
        case .stopped: dot = cTextSecondary; text = t("status.stopped"); busy = false
        case .failed(let code, _):
            dot = cDanger; text = t("status.error"); busy = false; showRetry = true
            note = strings["err.\(code)"] != nil ? t("err.\(code)") : t("err.unknown")
        }
        relabel()
        statusDot.layer?.backgroundColor = dot.cgColor
        if statusLabel.stringValue != text {
            statusLabel.stringValue = text
            NSAccessibility.post(element: statusLabel, notification: .announcementRequested, userInfo: [.announcement: text, .priority: NSAccessibilityPriorityLevel.medium.rawValue])
        }
        statusLabel.setAccessibilityLabel(text)
        spinner.isHidden = !busy || NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        if busy { spinner.startAnimation(nil) } else { spinner.stopAnimation(nil) }

        // Network and QR (only meaningful while the game runs).
        let hostTab = segment.selectedSegment == 1
        let url = hostTab ? network.hostURL : network.joinURL
        let hasAddress = showActions && network.available && !url.isEmpty
        if showActions {
            switch network.mode {
            case "loopback": note = note.isEmpty ? t("net.loopback") : note
            case "fixed": note = note.isEmpty ? t("net.fixed") : note
            case "none": note = note.isEmpty ? (network.interfaces.isEmpty ? t("net.nolan") : t("net.vpnonly")) : note
            default: break
            }
            if network.preferenceMissing && network.mode != "none" { note = note.isEmpty ? t("net.missing") : note + "\n" + t("net.missing") }
            if let changed = changedNote { note = note.isEmpty ? changed : note + "\n" + changed }
        }
        noteLabel.stringValue = note
        noteLabel.isHidden = note.isEmpty
        primary.isHidden = !showActions; boardRow.isHidden = !showActions
        primary.setLabel(resumable ? t("btn.resume") : t("btn.newGame"))
        retry.isHidden = !showRetry
        segment.isHidden = !hasAddress
        netBox.isHidden = !hasAddress
        networkRow.isHidden = !(showActions && !network.interfaces.isEmpty)
        hintLabel.isHidden = !hasAddress
        if hasAddress {
            netTitle.stringValue = hostTab ? t("net.host") : t("net.join")
            addressField.stringValue = url
            if qrKey != url { qrKey = url; qrView.image = qrImage(url, side: 264) }
            qrView.setAccessibilityLabel(hostTab ? t("a11y.qr.host") : t("a11y.qr.players"))
        }
        if showActions { rebuildNetworkPopup() }
        if let version = ready?.version, !version.isEmpty { versionLabel.stringValue = t("exp.label") + " · " + version }
        dataButton.isEnabled = !restoring
    }

    // MARK: Automation (tests only)

    var automated = false
    func maybeAutomate() {
        let env = ProcessInfo.processInfo.environment
        guard !automated else { return }
        if let path = env["SCATTAFRASE_SELFTEST"] { automated = true; selfTest(path) } else if let script = env["SCATTAFRASE_SCRIPT"] { automated = true; runScript(script) }
    }

    func snapshot() -> [String: Any] {
        let failed: Bool = { if case .failed = phase { return true } else { return false } }()
        return ["language": language.code, "status": statusLabel.stringValue, "failed": failed, "errorCode": failed ? lastErrorCode : "", "note": noteLabel.isHidden ? "" : noteLabel.stringValue,
                "retryVisible": !retry.isHidden, "primaryLabel": primary.attributedTitle.string, "primaryVisible": !primary.isHidden, "boardVisible": !board.isHidden, "resumable": resumable, "playing": playing,
                "address": addressField.stringValue, "qrDecoded": qrView.isHidden || netBox.isHidden ? "" : decodeQR(qrView.image), "qrVisible": !netBox.isHidden && !qrView.isHidden, "segment": segment.selectedSegment, "networkMode": network.mode, "networkSelected": network.selectedName ?? "",
                "networkChoices": networkPopup.itemTitles, "networkPopupVisible": !networkRow.isHidden, "joinURL": network.joinURL, "hostURL": network.hostURL, "adopted": ready?.adopted ?? false, "windowVisible": window.isVisible, "dataWindowVisible": dataManager.window?.isVisible ?? false, "dataRows": dataManager.items.count, "dataStatus": dataManager.status.stringValue,
                "accessibility": accessibilityReport(), "labels": [primary.attributedTitle.string, board.attributedTitle.string, content.attributedTitle.string, dataButton.attributedTitle.string, quit.attributedTitle.string]]
    }

    /// Every visible control with its accessible name and whether it is reachable (tests).
    func accessibilityReport() -> [[String: Any]] {
        let controls: [(String, NSView)] = [("primary", primary), ("board", board), ("content", content), ("retry", retry), ("segment", segment), ("copy", copyAddress), ("network", networkPopup), ("data", dataButton), ("more", more), ("help", helpButton), ("quit", quit), ("qr", qrView), ("address", addressField), ("status", statusLabel)]
        return controls.filter { !$0.1.isHidden }.map { name, view in ["control": name, "label": view.accessibilityLabel() ?? "", "role": view.accessibilityRole()?.rawValue ?? "", "enabled": view.isAccessibilityEnabled(), "keyView": view.canBecomeKeyView] }
    }

    func screenshot(_ path: String) {
        if let view = window.contentView, let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) {
            view.cacheDisplay(in: view.bounds, to: rep)
            if let png = rep.representation(using: .png, properties: [:]) { try? png.write(to: URL(fileURLWithPath: path)) }
        }
    }

    func selfTest(_ path: String) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            self.render()
            self.mark("usable")
            if let shot = ProcessInfo.processInfo.environment["SCATTAFRASE_SELFTEST_SHOT"] { self.screenshot(shot) }
            let failed: Bool = { if case .failed = self.phase { return true } else { return false } }()
            if !failed { for button in [self.primary!, self.board!, self.content!] where !button.isHidden { button.performClick(nil) } }
            var report = self.snapshot()
            report["timingsMs"] = self.timings
            if let data = try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys]) { try? data.write(to: URL(fileURLWithPath: path)) }
            NSApp.terminate(nil)
        }
    }

    /// Script commands (one per line): lang:xx · primary · board · content · segment:host|players · network:<name|auto> · data · backup · verify · restore · choose · copy · help · quit · wait:<s> · shot:<file> · stay.
    /// After every command a snapshot is appended to SCATTAFRASE_SCRIPT_LOG.
    func runScript(_ path: String) {
        let lines = ((try? String(contentsOfFile: path, encoding: .utf8)) ?? "").split(separator: "\n").map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && !$0.hasPrefix("#") }
        let log = ProcessInfo.processInfo.environment["SCATTAFRASE_SCRIPT_LOG"]
        func step(_ index: Int) {
            guard index < lines.count else { if !lines.contains("stay") { NSApp.terminate(nil) }; return }
            let line = lines[index]
            let parts = line.split(separator: ":", maxSplits: 1).map(String.init)
            let arg = parts.count > 1 ? parts[1] : ""
            let finish = { [weak self] in
                guard let self = self else { return }
                self.render()
                var snap = self.snapshot(); snap["command"] = line
                appendLine(log, snap)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { step(index + 1) }
            }
            switch parts[0] {
            case "lang": setLanguage(Lang.from(code: arg) ?? .en); finish()
            case "primary": actPrimary(); finish()
            case "board": actBoard(); finish()
            case "content": actContent(); finish()
            case "segment": segment.selectedSegment = arg == "host" ? 1 : 0; render(); finish()
            case "network": chooseNetwork(arg); DispatchQueue.main.asyncAfter(deadline: .now() + 2.5, execute: finish)
            case "copy": actCopyAddress(); finish()
            case "help": actHelp(); finish()
            case "data": dataManager.show(); dataManager.refresh(completion: finish)
            case "backup": dataManager.createBackup(completion: finish)
            case "verify": dataManager.verifySelected(completion: finish)
            case "restore": dataManager.restoreSelected(completion: finish)
            case "choose": dataManager.restoreSelected(archive: ProcessInfo.processInfo.environment["SCATTAFRASE_CHOOSE_FILE"], completion: finish)
            case "wait": DispatchQueue.main.asyncAfter(deadline: .now() + (Double(arg) ?? 1), execute: finish)
            case "shot": screenshot(arg); finish()
            case "shotdata":
                if let view = dataManager.window?.contentView, let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) {
                    view.cacheDisplay(in: view.bounds, to: rep)
                    if let png = rep.representation(using: .png, properties: [:]) { try? png.write(to: URL(fileURLWithPath: arg)) }
                }
                finish()
            case "retry": actRetry(); DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: finish)
            case "closewindow": _ = windowShouldClose(window); finish()
            case "reopen": _ = applicationShouldHandleReopen(NSApp, hasVisibleWindows: false); finish()
            case "quit": finish(); DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { NSApp.terminate(nil) }
            default: finish()
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { step(0) }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
