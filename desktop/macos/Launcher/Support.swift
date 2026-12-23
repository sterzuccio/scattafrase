// ScattaFrase desktop launcher for macOS (Apple Silicon). A thin native shell: it starts the existing
// production server through the supervisor (bootstrap/scripts/desktop-cli.mjs, run with the embedded
// Node.js), shows its state, and opens the game in the browser of the system. No game logic, no
// second server, no telemetry, no network access of its own.
//
// Environment (tests and advanced use only): SCATTAFRASE_DATA_DIR, PORT, HOST are passed to the
// supervisor; SCATTAFRASE_LANG forces the language; SCATTAFRASE_OPEN_LOG=<file> records the URLs the
// buttons would open instead of opening them; SCATTAFRASE_SELFTEST=<file> clicks the visible buttons
// once the game is ready, writes a JSON report and quits.
import Cocoa
import CoreImage

// MARK: - Palette (shared/design-tokens.json)

func hex(_ value: UInt32, alpha: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat((value >> 16) & 0xFF) / 255, green: CGFloat((value >> 8) & 0xFF) / 255, blue: CGFloat(value & 0xFF) / 255, alpha: alpha)
}
let cBackground = hex(0x080B16), cSurface = hex(0x11162A), cSurface2 = hex(0x171E36), cBorder = hex(0x2C3558)
let cText = hex(0xF7F8FC), cTextSecondary = hex(0xAEB7D0), cGold = hex(0xF5C451), cCyan = hex(0x35D4FF)
let cSuccess = hex(0x49D17D), cDanger = hex(0xFF5C6C), cWarning = hex(0xFF9F43)

// MARK: - Language

/// True when a test drives the launcher: it then never stores preferences (language, declined import, window position).
let isAutomated: Bool = {
    let env = ProcessInfo.processInfo.environment
    return env["SCATTAFRASE_SCRIPT"] != nil || env["SCATTAFRASE_SELFTEST"] != nil || env["SCATTAFRASE_ALERT_ANSWERS"] != nil
}()

func remember(_ value: Any, forKey key: String) { if !isAutomated { UserDefaults.standard.set(value, forKey: key) } }

var language: Lang = {
    let env = ProcessInfo.processInfo.environment
    if let forced = env["SCATTAFRASE_LANG"], let lang = Lang.from(code: forced) { return lang }
    if !isAutomated, let saved = UserDefaults.standard.string(forKey: "language"), let lang = Lang.from(code: saved) { return lang }
    for preferred in Locale.preferredLanguages {
        let code = String(preferred.prefix(2))
        if let lang = Lang.from(code: code) { return lang }
    }
    return .en
}()

func t(_ key: String) -> String {
    guard let row = strings[key] else { return key }
    return row[language.rawValue]
}

func t(_ key: String, _ args: String...) -> String {
    var text = t(key)
    for arg in args {
        if let range = text.range(of: "%@") { text.replaceSubrange(range, with: arg) }
    }
    return text
}

// MARK: - Opening URLs and files (single place, so tests can record instead of open)

func openURL(_ url: URL) {
    if let log = ProcessInfo.processInfo.environment["SCATTAFRASE_OPEN_LOG"] {
        let line = url.absoluteString + "\n"
        if let handle = FileHandle(forWritingAtPath: log) {
            handle.seekToEndOfFile()
            handle.write(line.data(using: .utf8)!)
            try? handle.close()
        } else {
            try? line.write(toFile: log, atomically: true, encoding: .utf8)
        }
        return
    }
    NSWorkspace.shared.open(url)
}

// MARK: - Dialogs and automation (tests only: environment variables, never set in normal use)
// SCATTAFRASE_ALERT_ANSWERS="1,0,…" answers the dialogs in order (index of the button) instead of showing them;
// SCATTAFRASE_ALERT_LOG=<file> records every dialog (title, body, buttons, answer) as one JSON line.

let automationEnv = ProcessInfo.processInfo.environment
var scriptedAnswers: [Int] = (automationEnv["SCATTAFRASE_ALERT_ANSWERS"] ?? "").split(separator: ",").compactMap { Int($0.trimmingCharacters(in: .whitespaces)) }
let automationActive = automationEnv["SCATTAFRASE_ALERT_ANSWERS"] != nil

func appendLine(_ path: String?, _ object: [String: Any]) {
    guard let path = path, let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]) else { return }
    let line = data + Data("\n".utf8)
    if let handle = FileHandle(forWritingAtPath: path) {
        handle.seekToEndOfFile(); handle.write(line); try? handle.close()
    } else {
        try? line.write(to: URL(fileURLWithPath: path))
    }
}

/// Shows a dialog and returns the index of the pressed button (first button = 0, the default one).
@discardableResult
func ask(_ title: String, _ body: String = "", buttons: [String] = ["OK"]) -> Int {
    if automationActive {
        let answer = scriptedAnswers.isEmpty ? 0 : scriptedAnswers.removeFirst()
        appendLine(automationEnv["SCATTAFRASE_ALERT_LOG"], ["title": title, "body": body, "buttons": buttons, "answer": answer])
        return answer
    }
    let alert = NSAlert()
    alert.messageText = title
    alert.informativeText = body
    for button in buttons { alert.addButton(withTitle: button) }
    return Int(alert.runModal().rawValue) - Int(NSApplication.ModalResponse.alertFirstButtonReturn.rawValue)
}

// MARK: - Views

final class PillButton: NSButton {
    var fill: NSColor = cSurface2 { didSet { needsDisplay = true } }
    var ink: NSColor = cText { didSet { updateTitle() } }
    var prominent = false
    private var label = ""

    convenience init(title: String, prominent: Bool, target: AnyObject?, action: Selector?) {
        self.init(frame: .zero)
        self.target = target
        self.action = action
        self.prominent = prominent
        self.label = title
        isBordered = false
        focusRingType = .exterior
        wantsLayer = true
        layer?.cornerRadius = prominent ? 14 : 10
        layer?.borderWidth = prominent ? 0 : 1
        layer?.borderColor = cBorder.cgColor
        fill = prominent ? cGold : cSurface2
        ink = prominent ? hex(0x1A1204) : cText
        translatesAutoresizingMaskIntoConstraints = false
        heightAnchor.constraint(equalToConstant: prominent ? 54 : 40).isActive = true
        setAccessibilityRole(.button)
        setAccessibilityLabel(title)
        updateTitle()
        layer?.backgroundColor = fill.cgColor
    }

    func setLabel(_ text: String) {
        label = text
        setAccessibilityLabel(text)
        updateTitle()
    }

    private func updateTitle() {
        let style = NSMutableParagraphStyle()
        style.alignment = .center
        style.lineBreakMode = .byTruncatingTail
        attributedTitle = NSAttributedString(string: label, attributes: [
            .font: NSFont.systemFont(ofSize: prominent ? 18 : 14, weight: prominent ? .heavy : .semibold),
            .foregroundColor: ink, .paragraphStyle: style
        ])
    }

    override var intrinsicContentSize: NSSize {
        let base = super.intrinsicContentSize
        return NSSize(width: base.width + 36, height: base.height)
    }

    override func viewDidChangeEffectiveAppearance() { layer?.backgroundColor = fill.cgColor }
    override var isHighlighted: Bool {
        didSet { layer?.backgroundColor = (isHighlighted ? fill.blended(withFraction: 0.25, of: .white) ?? fill : fill).cgColor }
    }
}

/// Decodes the QR code that is shown (tests): proves that it carries exactly the address and nothing else.
func decodeQR(_ image: NSImage?) -> String {
    guard let image = image, let tiff = image.tiffRepresentation, let ci = CIImage(data: tiff), let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh]) else { return "" }
    return (detector.features(in: ci).first as? CIQRCodeFeature)?.messageString ?? ""
}

func qrImage(_ text: String, side: CGFloat) -> NSImage? {
    guard let filter = CIFilter(name: "CIQRCodeGenerator") else { return nil }
    filter.setValue(text.data(using: .utf8), forKey: "inputMessage")
    filter.setValue("M", forKey: "inputCorrectionLevel")
    guard let output = filter.outputImage else { return nil }
    let scale = side / output.extent.width
    let scaled = output.transformed(by: CGAffineTransform(scaleX: floor(scale), y: floor(scale)))
    let rep = NSCIImageRep(ciImage: scaled)
    let image = NSImage(size: NSSize(width: side, height: side))
    image.addRepresentation(rep)
    return image
}

// MARK: - Supervisor

struct NetworkInterface {
    var name: String
    var address: String
    var kind: String
    var port: String
    var autoEligible: Bool
    var selected: Bool
}

struct Network {
    var interfaces: [NetworkInterface] = []
    var selectedName: String?
    var mode = "none"          // auto | manual | none | loopback | fixed
    var preference = "auto"
    var preferenceMissing = false
    var available = false
    var joinURL = ""
    var hostURL = ""

    init() {}
    init(event: [String: Any]) {
        let net = event["localNet"] as? [String: Any] ?? [:]
        let urls = event["urls"] as? [String: Any] ?? [:]
        available = net["available"] as? Bool ?? false
        selectedName = net["selected"] as? String
        mode = net["mode"] as? String ?? "none"
        preference = net["preference"] as? String ?? "auto"
        preferenceMissing = net["preferenceMissing"] as? Bool ?? false
        joinURL = urls["join"] as? String ?? ""
        hostURL = urls["host"] as? String ?? ""
        for item in net["interfaces"] as? [[String: Any]] ?? [] {
            interfaces.append(NetworkInterface(name: item["name"] as? String ?? "", address: item["address"] as? String ?? "", kind: item["kind"] as? String ?? "other", port: item["port"] as? String ?? "", autoEligible: item["autoEligible"] as? Bool ?? false, selected: item["selected"] as? Bool ?? false))
        }
    }
}

struct Ready {
    var adopted: Bool
    var port: Int
    var version: String
    var dataDir: String
}

enum Phase { case starting, preparing, migrating, ready, restoring, stopped, failed(String, String) }

final class OutputBox {
    private let lock = NSLock()
    private var storage = Data()
    func append(_ chunk: Data) { lock.lock(); storage.append(chunk); lock.unlock() }
    var data: Data { lock.lock(); defer { lock.unlock() }; return storage }
}

final class Supervisor {
    private var process: Process?
    private var stdin: Pipe?
    private var buffer = Data()
    var onEvent: (([String: Any]) -> Void)?
    var onExit: ((Int32) -> Void)?
    private(set) var running = false
    private var stopWaiters: [() -> Void] = []
    private let flagLock = NSLock()
    private var exitedFlag = false
    var processExited: Bool { flagLock.lock(); defer { flagLock.unlock() }; return exitedFlag }

    static var resources: URL { Bundle.main.resourceURL ?? URL(fileURLWithPath: Bundle.main.bundlePath) }
    static var nodeURL: URL { resources.appendingPathComponent("runtime/bin/node") }
    static var appDirectory: URL { resources.appendingPathComponent("app") }

    static func environment() -> [String: String] {
        // Clean on purpose: nothing from a shell profile or PATH is needed or used.
        var env: [String: String] = ["HOME": NSHomeDirectory(), "PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8", "TMPDIR": NSTemporaryDirectory()]
        let source = ProcessInfo.processInfo.environment
        for key in ["SCATTAFRASE_DATA_DIR", "PORT", "HOST", "NITRO_HOST", "NITRO_PORT", "SCATTAFRASE_TEST_INTERFACES"] { if let value = source[key] { env[key] = value } }
        return env
    }

    func command(_ args: [String]) -> Process {
        let p = Process()
        p.executableURL = Supervisor.nodeURL
        p.arguments = [Supervisor.appDirectory.appendingPathComponent("bootstrap/scripts/desktop-cli.mjs").path] + args
        p.currentDirectoryURL = Supervisor.appDirectory
        p.environment = Supervisor.environment()
        return p
    }

    /// Runs a short supervisor command and returns its standard output.
    func run(_ args: [String], completion: @escaping (Int32, String) -> Void) {
        let p = command(args)
        let out = Pipe()
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        p.standardInput = FileHandle.nullDevice
        // The output is drained while the process runs: a full pipe would otherwise block the child.
        let collected = OutputBox()
        out.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            if chunk.isEmpty { handle.readabilityHandler = nil } else { collected.append(chunk) }
        }
        p.terminationHandler = { proc in
            let rest = out.fileHandleForReading.readDataToEndOfFile()
            collected.append(rest)
            DispatchQueue.main.async { completion(proc.terminationStatus, String(data: collected.data, encoding: .utf8) ?? "") }
        }
        do { try p.run() } catch { completion(127, "") }
    }

    /// One JSON command line to the supervisor (network choice). Ignored when it is not running.
    func send(_ command: [String: Any]) {
        guard running, let data = try? JSONSerialization.data(withJSONObject: command) else { return }
        try? stdin?.fileHandleForWriting.write(contentsOf: data + Data("\n".utf8))
    }

    func start() {
        guard !running else { return }
        let p = command(["serve"])
        let out = Pipe(), input = Pipe()
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        p.standardInput = input
        buffer = Data()
        flagLock.lock(); exitedFlag = false; flagLock.unlock()
        out.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil; return }
            DispatchQueue.main.async { self?.consume(data) }
        }
        p.terminationHandler = { [weak self] proc in
            if let me = self { me.flagLock.lock(); me.exitedFlag = true; me.flagLock.unlock() }
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.running = false
                self.onExit?(proc.terminationStatus)
                let waiters = self.stopWaiters
                self.stopWaiters = []
                for waiter in waiters { waiter() }
            }
        }
        do {
            try p.run()
            process = p
            stdin = input
            running = true
        } catch {
            onEvent?(["event": "error", "code": "missing-files", "detail": "\(error)"])
        }
    }

    private func consume(_ data: Data) {
        buffer.append(data)
        while let newline = buffer.firstIndex(of: 0x0A) {
            let line = buffer.subdata(in: buffer.startIndex..<newline)
            buffer.removeSubrange(buffer.startIndex...newline)
            if let object = try? JSONSerialization.jsonObject(with: line) as? [String: Any] { onEvent?(object) }
        }
    }

    /// Orderly stop: the supervisor stops the server with SIGTERM and exits; killed after 28 s as a last resort.
    func stop(completion: @escaping () -> Void) {
        guard let p = process, running else { completion(); return }
        // Foundation reads terminationHandler when the process starts: waiters are called from that handler.
        stopWaiters.append(completion)
        try? stdin?.fileHandleForWriting.close()
        p.terminate()
        DispatchQueue.global().asyncAfter(deadline: .now() + 28) { if p.isRunning { kill(p.processIdentifier, SIGKILL) } }
    }
}

