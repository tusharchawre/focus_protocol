// Focus Protocol for Mac: a menu-bar app with a window. It keeps the local server
// (Resources/focus-protocol-server, compiled from mac/server.ts) running and restarts it if it
// stops, shows the app's screens in a window (the app's web build, served by that server), and
// starts at login. In the Dock only while the window is open. Built by mac/build-app.ts.
import AppKit
import ServiceManagement
import WebKit

private let port = 47300
private let appURL = URL(string: "http://127.0.0.1:\(port)/")!

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var statusItem: NSStatusItem!
    private var server: Process?
    private var window: NSWindow?
    private var webView: WKWebView?
    private var quitting = false
    /// The page the window opens on: "" for Today, "mac" for pairing.
    private var startPath = ""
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
                styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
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
            win.center()
            win.setFrameAutosaveName("FocusProtocolWindow")
            window = win
            webView = web
            loadWhenReady(attempt: 0)
        }
        NSApp.setActivationPolicy(.regular)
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
