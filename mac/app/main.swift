// Focus Protocol for Mac: a menu-bar app with a window. It keeps the local server
// (Resources/focus-protocol-server, compiled from mac/server.ts) running and restarts it if it
// stops, shows the app's screens in a window (the app's web build, served by that server), and
// starts at login. In the Dock only while the window is open. Built by mac/build-app.ts.
import AppKit
import ServiceManagement
import WebKit

private let port = 47300
private let appURL = URL(string: "http://127.0.0.1:\(port)/")!

/// Browsers whose address the Mac reads (one permission prompt each): "active tab" for
/// Chromium-based ones, "current tab" for Safari.
private let browserTabs: [String: String] = [
    "com.brave.Browser": "active tab",
    "com.google.Chrome": "active tab",
    "com.microsoft.edgemac": "active tab",
    "company.thebrowser.Browser": "active tab",
    "com.apple.Safari": "current tab",
]
/// No input for this long: away (like the phone's screen going off).
private let awayAfter: Double = 120

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var statusItem: NSStatusItem!
    private var server: Process?
    private var window: NSWindow?
    private var webView: WKWebView?
    private var quitting = false
    /// The page the window opens on: "" for Today, "mac" for pairing.
    private var startPath = ""
    private var lastURL: String?
    private var away = false
    private var browserTimer: Timer?
    private var idleTimer: Timer?
    private var restarts = 0
    private let termSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    private let stateItem = NSMenuItem(title: "Starting…", action: nil, keyEquivalent: "")
    private let loginItem = NSMenuItem(title: "Start at login", action: #selector(toggleLogin), keyEquivalent: "")
    private let logURL = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Logs/focus-protocol.log")

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMainMenu()
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        let image = NSImage(systemSymbolName: "circle.dashed", accessibilityDescription: "Focus Protocol")
        image?.isTemplate = true
        statusItem.button?.image = image

        let menu = NSMenu()
        menu.autoenablesItems = false
        menu.addItem(withTitle: "Open Focus Protocol", action: #selector(openWindow), keyEquivalent: "o").target = self
        menu.addItem(withTitle: "Pair your phone…", action: #selector(openPairing), keyEquivalent: "p").target = self
        menu.addItem(.separator())
        stateItem.isEnabled = false
        menu.addItem(stateItem)
        menu.addItem(withTitle: "Show log", action: #selector(openLog), keyEquivalent: "").target = self
        menu.addItem(.separator())
        loginItem.target = self
        menu.addItem(loginItem)
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit Focus Protocol", action: #selector(quit), keyEquivalent: "q").target = self
        statusItem.menu = menu

        // First launch: start at login, since the Mac tracks and blocks in the background.
        if !UserDefaults.standard.bool(forKey: "loginConfigured") {
            UserDefaults.standard.set(true, forKey: "loginConfigured")
            try? SMAppService.mainApp.register()
        }
        refreshLoginItem()
        // `kill` and logout send SIGTERM, which skips applicationWillTerminate: stop the server first.
        signal(SIGTERM, SIG_IGN)
        termSource.setEventHandler { [weak self] in self?.quit() }
        termSource.resume()
        startServer()
        openWindow()
        // Once the server is up: watch what's in front, to count it and to block.
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.startWatching() }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openWindow()
        return true
    }

    // MARK: window

    @objc private func openWindow() {
        if window == nil {
            let config = WKWebViewConfiguration()
            let web = WKWebView(frame: .zero, configuration: config)
            web.setValue(false, forKey: "drawsBackground")
            let win = NSWindow(
                contentRect: NSRect(x: 0, y: 0, width: 420, height: 820),
                // A real title bar (black, no title): the page sits under it, so the window drags by it.
                styleMask: [.titled, .closable, .miniaturizable, .resizable],
                backing: .buffered,
                defer: false
            )
            win.title = "Focus Protocol"
            win.titlebarAppearsTransparent = true
            win.titleVisibility = .hidden
            win.backgroundColor = .black
            win.appearance = NSAppearance(named: .darkAqua)
            win.minSize = NSSize(width: 360, height: 600)
            win.contentView = web
            win.isReleasedWhenClosed = false
            win.delegate = self
            // Back where it was last time; centred only the first time.
            if !win.setFrameUsingName("FocusProtocolWindow") { win.center() }
            win.setFrameAutosaveName("FocusProtocolWindow")
            window = win
            webView = web
            loadWhenReady(attempt: 0)
        }
        NSApp.setActivationPolicy(.regular)
        if webView?.url?.path.hasPrefix("/blocked") == true, startPath.isEmpty {
            webView?.load(URLRequest(url: appURL))
        }
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    /// The server takes a moment on first start: wait for /api/status, then load the app.
    private func loadWhenReady(attempt: Int) {
        var request = URLRequest(url: appURL.appendingPathComponent("api/status"))
        request.timeoutInterval = 1
        URLSession.shared.dataTask(with: request) { [weak self] _, response, _ in
            DispatchQueue.main.async {
                guard let self else { return }
                if (response as? HTTPURLResponse)?.statusCode == 200 {
                    self.webView?.load(URLRequest(url: appURL.appendingPathComponent(self.startPath)))
                } else if attempt < 60 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                        self.loadWhenReady(attempt: attempt + 1)
                    }
                }
            }
        }.resume()
    }

    func windowWillClose(_ notification: Notification) {
        // Back to the menu bar only; the window keeps its page for next time.
        NSApp.setActivationPolicy(.accessory)
    }

    /// Without an Edit menu, copy and paste don't work in the window's text fields.
    private func buildMainMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Hide Focus Protocol", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: "Quit Focus Protocol", action: #selector(quit), keyEquivalent: "q").target = self
        appItem.submenu = appMenu
        main.addItem(appItem)

        let editItem = NSMenuItem()
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        main.addItem(editItem)

        let windowItem = NSMenuItem()
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Reload", action: #selector(reload), keyEquivalent: "r").target = self
        windowItem.submenu = windowMenu
        main.addItem(windowItem)
        NSApp.mainMenu = main
    }

    /// Settings › Mac in the window: the QR the phone scans.
    @objc private func openPairing() {
        if window == nil {
            startPath = "mac"
            openWindow()
        } else {
            openWindow()
            webView?.load(URLRequest(url: appURL.appendingPathComponent("mac")))
        }
    }

    @objc private func reload() {
        webView?.load(URLRequest(url: appURL))
    }

    // MARK: tracking and blocking

    /// The app in front (and the browser's address) to the server, which records it as the Mac's
    /// events and answers whether to block it (mac/activity.ts).
    private func startWatching() {
        let ws = NSWorkspace.shared.notificationCenter
        ws.addObserver(self, selector: #selector(appActivated(_:)), name: NSWorkspace.didActivateApplicationNotification, object: nil)
        ws.addObserver(self, selector: #selector(wentAway), name: NSWorkspace.willSleepNotification, object: nil)
        ws.addObserver(self, selector: #selector(wentAway), name: NSWorkspace.screensDidSleepNotification, object: nil)
        ws.addObserver(self, selector: #selector(cameBack), name: NSWorkspace.didWakeNotification, object: nil)
        ws.addObserver(self, selector: #selector(cameBack), name: NSWorkspace.screensDidWakeNotification, object: nil)
        let dn = DistributedNotificationCenter.default()
        dn.addObserver(self, selector: #selector(locked), name: NSNotification.Name("com.apple.screenIsLocked"), object: nil)
        dn.addObserver(self, selector: #selector(unlocked), name: NSNotification.Name("com.apple.screenIsUnlocked"), object: nil)
        browserTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.pollBrowser() }
        idleTimer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in self?.checkIdle() }
        reportFront()
    }

    @objc private func appActivated(_ note: Notification) {
        guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
        lastURL = nil
        report(app, url: browserTabs[app.bundleIdentifier ?? ""] != nil ? activeURL(of: app) : nil)
    }

    private func reportFront() {
        lastURL = nil
        guard let app = NSWorkspace.shared.frontmostApplication else { return }
        report(app, url: browserTabs[app.bundleIdentifier ?? ""] != nil ? activeURL(of: app) : nil)
    }

    private func pollBrowser() {
        guard !away, let app = NSWorkspace.shared.frontmostApplication,
              browserTabs[app.bundleIdentifier ?? ""] != nil else { return }
        let url = activeURL(of: app)
        if url != lastURL { report(app, url: url) }
    }

    private func activeURL(of app: NSRunningApplication) -> String? {
        guard let id = app.bundleIdentifier, let tab = browserTabs[id] else { return nil }
        let source = "tell application id \"\(id)\" to if (count of windows) > 0 then get URL of \(tab) of front window"
        var error: NSDictionary?
        return NSAppleScript(source: source)?.executeAndReturnError(&error).stringValue
    }

    private func report(_ app: NSRunningApplication, url: String?) {
        guard let id = app.bundleIdentifier, id != Bundle.main.bundleIdentifier else { return }
        lastURL = url
        var body: [String: Any] = ["kind": "app", "app": id, "name": app.localizedName ?? id]
        if browserTabs[id] != nil {
            body["browser"] = true
            if let url { body["url"] = url }
        }
        post("api/activity", body) { [weak self] answer in
            guard let block = answer?["block"] as? [String: Any],
                  let kind = block["kind"] as? String, let page = block["page"] as? String else { return }
            DispatchQueue.main.async { self?.enforce(app, kind: kind, page: page) }
        }
    }

    /// A blocked site: its tab goes to the block page. A blocked app: hidden, and the window
    /// shows the block page.
    private func enforce(_ app: NSRunningApplication, kind: String, page: String) {
        if kind == "site", let id = app.bundleIdentifier, let tab = browserTabs[id] {
            let source = "tell application id \"\(id)\" to set URL of \(tab) of front window to \"\(page)\""
            var error: NSDictionary?
            NSAppleScript(source: source)?.executeAndReturnError(&error)
            lastURL = page
        } else {
            app.hide()
            openWindow()
            if let url = URL(string: page) { webView?.load(URLRequest(url: url)) }
        }
    }

    private func checkIdle() {
        guard let any = CGEventType(rawValue: UInt32.max) else { return }
        let idle = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: any)
        if idle >= awayAfter && !away {
            away = true
            post("api/activity", ["kind": "away", "ts": (Date().timeIntervalSince1970 - idle) * 1000])
        } else if idle < awayAfter && away {
            away = false
            post("api/activity", ["kind": "back"])
            reportFront()
        }
    }

    @objc private func wentAway() {
        guard !away else { return }
        away = true
        post("api/activity", ["kind": "sleep"])
    }

    @objc private func cameBack() {
        guard away else { return }
        away = false
        post("api/activity", ["kind": "wake"])
        reportFront()
    }

    @objc private func locked() {
        away = true
        post("api/activity", ["kind": "lock"])
    }

    @objc private func unlocked() {
        away = false
        post("api/activity", ["kind": "unlock"])
        reportFront()
    }

    private func post(_ path: String, _ body: [String: Any], done: (([String: Any]?) -> Void)? = nil) {
        var request = URLRequest(url: appURL.appendingPathComponent(path))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        request.timeoutInterval = 2
        URLSession.shared.dataTask(with: request) { data, _, _ in
            let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            done?(json)
        }.resume()
    }

    // MARK: server

    private func startServer() {
        guard let binary = Bundle.main.url(forResource: "focus-protocol-server", withExtension: nil),
              let web = Bundle.main.resourceURL?.appendingPathComponent("web")
        else {
            setState("Server missing from the app")
            return
        }
        if !FileManager.default.fileExists(atPath: logURL.path) {
            FileManager.default.createFile(atPath: logURL.path, contents: nil)
        }
        let log = try? FileHandle(forWritingTo: logURL)
        log?.seekToEndOfFile()

        let process = Process()
        process.executableURL = binary
        var env = ProcessInfo.processInfo.environment
        env["FP_WEB_DIR"] = web.path
        if let fonts = Bundle.main.resourceURL?.appendingPathComponent("fonts") {
            env["FP_FONTS_DIR"] = fonts.path
        }
        env["FP_PORT"] = String(port)
        process.environment = env
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty else { return }
            log?.write(data)
            if let text = String(data: data, encoding: .utf8), text.contains("Listening on") {
                DispatchQueue.main.async { self?.restarts = 0 }
            }
        }
        process.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async { self?.serverStopped() }
        }
        do {
            try process.run()
            server = process
            setState("Running")
        } catch {
            setState("Couldn't start: \(error.localizedDescription)")
        }
    }

    private func serverStopped() {
        server = nil
        if quitting { return }
        restarts += 1
        setState("Stopped · restarting…")
        let delay = min(30.0, Double(restarts) * 2)
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in self?.startServer() }
    }

    private func setState(_ text: String) {
        stateItem.title = text
        statusItem?.button?.appearsDisabled = server == nil
    }

    // MARK: actions

    @objc private func openLog() {
        NSWorkspace.shared.open(logURL)
    }

    @objc private func toggleLogin() {
        let service = SMAppService.mainApp
        if service.status == .enabled {
            try? service.unregister()
        } else {
            try? service.register()
        }
        refreshLoginItem()
    }

    private func refreshLoginItem() {
        loginItem.state = SMAppService.mainApp.status == .enabled ? .on : .off
    }

    @objc private func quit() {
        quitting = true
        server?.terminate()
        NSApp.terminate(nil)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
