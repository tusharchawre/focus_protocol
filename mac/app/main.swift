// Focus Protocol for Mac: a menu-bar app with a window. It keeps the local server
// (Resources/focus-protocol-server, compiled from mac/server.ts) running and restarts it if it
// stops, shows the app's screens in a window (the app's web build, served by that server), and
// starts at login. In the Dock only while the window is open. Built by mac/build-app.ts.
import AppKit
import IOKit.pwr_mgt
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

/// AppleScript that's true when window `w` is private (incognito): what's open there isn't
/// recorded, only blocked. Safari doesn't say, so its private windows count like any other.
private func privateTest(_ id: String) -> String {
    switch id {
    case "com.apple.Safari": return "false"
    case "company.thebrowser.Browser": return "(incognito of w)"
    default: return "(mode of w is not \"normal\")"
    }
}

/// A window's active tab: its address, and whether the window is private.
private struct Tab: Equatable {
    var url: String?
    var isPrivate = false
}
/// The smallest each window shape gets (content size).
private let portraitMin = NSSize(width: 405, height: 720)
private let landscapeMin = NSSize(width: 1024, height: 576)
/// No input for this long: away (like the phone's screen going off).
private let awayAfter: Double = 120

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    private var statusItem: NSStatusItem!
    private var server: Process?
    private var window: NSWindow?
    private var webView: WKWebView?
    private var quitting = false
    /// The page the window opens on: "" for Today, "mac" for pairing.
    private var startPath = ""
    private var lastTab: Tab?
    private var away = false
    private var browserTimer: Timer?
    private var mediaTimer: Timer?
    /// A browser is playing a video or audio: its site counts as in use, and the Mac isn't idle.
    private var mediaPlaying = false
    private var idleTimer: Timer?
    private var restarts = 0
    private let termSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    private let stateItem = NSMenuItem(title: "Starting…", action: nil, keyEquivalent: "")
    private let syncItem = NSMenuItem(title: "Phone not paired yet", action: nil, keyEquivalent: "")
    private var quitItems: [NSMenuItem] = []
    private var statusTimer: Timer?
    /// Strict on the Mac (mac/activity.ts strict): while locked, Quit is refused.
    private var strictLocked = false
    private var strictOpens: String?
    /// Browsers whose tabs AppleScript may read (Automation), as last reported to the server.
    private var automation: [String: Bool] = [:]
    private let loginItem = NSMenuItem(title: "Start at login", action: #selector(toggleLogin), keyEquivalent: "")
    private let logURL = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Logs/focus-protocol.log")

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMainMenu()
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.image = brandMark(alpha: 1)

        let menu = NSMenu()
        menu.autoenablesItems = false
        menu.addItem(withTitle: "Open Focus Protocol", action: #selector(openWindow), keyEquivalent: "o").target = self
        menu.addItem(withTitle: "Pair your phone…", action: #selector(openPairing), keyEquivalent: "p").target = self
        menu.addItem(.separator())
        stateItem.isEnabled = false
        menu.addItem(stateItem)
        syncItem.isEnabled = false
        menu.addItem(syncItem)
        menu.addItem(withTitle: "Show log", action: #selector(openLog), keyEquivalent: "").target = self
        menu.addItem(.separator())
        loginItem.target = self
        menu.addItem(loginItem)
        menu.addItem(.separator())
        let menuQuit = menu.addItem(withTitle: "Quit Focus Protocol", action: #selector(quit), keyEquivalent: "q")
        menuQuit.target = self
        quitItems.append(menuQuit)
        statusItem.menu = menu

        // First launch: start at login, since the Mac tracks and blocks in the background.
        if !UserDefaults.standard.bool(forKey: "loginConfigured") {
            UserDefaults.standard.set(true, forKey: "loginConfigured")
            try? SMAppService.mainApp.register()
        }
        refreshLoginItem()
        // `kill` and logout send SIGTERM, which skips applicationWillTerminate: stop the server first.
        signal(SIGTERM, SIG_IGN)
        termSource.setEventHandler { [weak self] in self?.forceQuit() }
        termSource.resume()
        startServer()
        openWindow()
        // Once the server is up: watch what's in front, to count it and to block.
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.startWatching() }
        // The menu's sync line and Strict, now and every 30 seconds.
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in self?.refreshStatus() }
        statusTimer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in self?.refreshStatus() }
    }

    // MARK: Strict and the menu's status

    /// The app icon's broken ring (assets/brand/logo-small.svg) as a menu bar template image.
    /// Arcs are (start, length) in degrees, clockwise from 12 o'clock. Dimmed when the phone
    /// hasn't synced in a day.
    private func brandMark(alpha: CGFloat) -> NSImage {
        let arcs: [(CGFloat, CGFloat)] = [(25.2, 93.6), (147.6, 79.2), (255.6, 36), (313.2, 21.6)]
        let image = NSImage(size: NSSize(width: 18, height: 18), flipped: false) { rect in
            let center = NSPoint(x: rect.midX, y: rect.midY)
            NSColor.black.withAlphaComponent(alpha).setStroke()
            for (start, length) in arcs {
                let path = NSBezierPath()
                path.appendArc(withCenter: center, radius: 6.8, startAngle: 90 - start,
                               endAngle: 90 - start - length, clockwise: true)
                path.lineWidth = 1.8
                path.lineCapStyle = .round
                path.stroke()
            }
            return true
        }
        image.isTemplate = true
        image.accessibilityDescription = "Focus Protocol"
        return image
    }

    private func get(_ path: String, done: @escaping ([String: Any]?) -> Void) {
        var request = URLRequest(url: appURL.appendingPathComponent(path))
        request.timeoutInterval = 2
        URLSession.shared.dataTask(with: request) { data, _, _ in
            let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            DispatchQueue.main.async { done(json) }
        }.resume()
    }

    private func refreshStatus() {
        get("api/sync/progress") { [weak self] body in
            guard let self, let body else { return }
            var image: String? = nil
            var alpha: CGFloat = 1
            if let progress = body["progress"] as? [String: Any],
               let done = progress["done"] as? Int, let total = progress["total"] as? Int {
                self.syncItem.title = "Syncing with the phone · \(done) of \(total)"
                image = "arrow.triangle.2.circlepath"
            } else if let last = body["lastPhoneSync"] as? Double {
                self.syncItem.title = "Phone synced \(self.ago(last))"
                alpha = Date().timeIntervalSince1970 * 1000 - last < 86_400_000 ? 1 : 0.5
            } else {
                self.syncItem.title = "Phone not paired yet"
                alpha = 0.5
            }
            if let image {
                let icon = NSImage(systemSymbolName: image, accessibilityDescription: "Focus Protocol")
                icon?.isTemplate = true
                self.statusItem.button?.image = icon
            } else {
                self.statusItem.button?.image = self.brandMark(alpha: alpha)
            }
        }
        get("api/blocker/strict") { [weak self] body in
            guard let self, let body else { return }
            self.strictLocked = body["locked"] as? Bool ?? false
            self.strictOpens = body["opens"] as? String
            let title = self.strictLocked
                ? "Quit (Strict: \(self.strictOpens.map { "opens at \($0)" } ?? "blocked all day"))"
                : "Quit Focus Protocol"
            for item in self.quitItems {
                item.title = title
                item.isEnabled = !self.strictLocked
            }
            // Strict keeps it starting at login too.
            if self.strictLocked && SMAppService.mainApp.status != .enabled {
                try? SMAppService.mainApp.register()
                self.refreshLoginItem()
            }
        }
    }

    private func ago(_ ms: Double) -> String {
        let min = Int((Date().timeIntervalSince1970 * 1000 - ms) / 60_000)
        if min < 1 { return "just now" }
        if min < 60 { return "\(min) min ago" }
        if min < 24 * 60 { return "\(min / 60) h ago" }
        return "\(min / (24 * 60)) d ago"
    }

    /// Asks the server right now (the cached answer can be 30 s old), waiting at most a second.
    private func lockedNow() -> Bool {
        let wait = DispatchSemaphore(value: 0)
        var locked = strictLocked
        var request = URLRequest(url: appURL.appendingPathComponent("api/blocker/strict"))
        request.timeoutInterval = 1
        URLSession.shared.dataTask(with: request) { data, _, _ in
            if let data, let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                locked = body["locked"] as? Bool ?? locked
            }
            wait.signal()
        }.resume()
        _ = wait.wait(timeout: .now() + 1)
        return locked
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        // Logging out, restarting or shutting down always works.
        let reason = NSAppleEventManager.shared().currentAppleEvent?
            .attributeDescriptor(forKeyword: AEKeyword(kAEQuitReason))?.enumCodeValue
        let system: [OSType] = [OSType(kAELogOut), OSType(kAEReallyLogOut), OSType(kAEShowRestartDialog),
                                OSType(kAEShowShutdownDialog), OSType(kAERestart), OSType(kAEShutDown)]
        if quitting || (reason.map { system.contains($0) } ?? false) { return .terminateNow }
        if lockedNow() {
            let alert = NSAlert()
            alert.messageText = "Strict is on"
            alert.informativeText = strictOpens.map { "Focus Protocol stays open while sites are blocked. It can quit after \($0), when they open." }
                ?? "Focus Protocol stays open while sites are blocked all day. Turn Strict off on the Blocking screen (it takes 24 hours)."
            alert.addButton(withTitle: "OK")
            NSApp.activate(ignoringOtherApps: true)
            alert.runModal()
            return .terminateCancel
        }
        return .terminateNow
    }

    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        server?.terminate()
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
            web.navigationDelegate = self
            web.uiDelegate = self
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
            win.contentMinSize = NSSize(width: portraitMin.width, height: landscapeMin.height)
            win.contentView = web
            win.isReleasedWhenClosed = false
            win.delegate = self
            // Back where it was last time (snapped to a shape); the first time, tall and centred.
            if win.setFrameUsingName("FocusProtocolWindow") {
                snap(win, landscape: nil, animate: false)
            } else {
                setShape(win, landscape: false, animate: false)
            }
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

    // MARK: window shapes (Raycast-style): tall 9:16 or wide 16:9, nothing in between

    func windowDidEndLiveResize(_ notification: Notification) {
        guard let win = notification.object as? NSWindow else { return }
        snap(win, landscape: nil, animate: true)
    }

    /// Snaps the window to the nearer shape (or the one asked for), keeping its height and
    /// centre, inside the screen.
    private func snap(_ win: NSWindow, landscape wanted: Bool?, animate: Bool) {
        guard let visible = (win.screen ?? NSScreen.main)?.visibleFrame else { return }
        let content = win.contentRect(forFrameRect: win.frame)
        let landscape = wanted ?? (content.width > content.height)
        let ratio: CGFloat = landscape ? 16.0 / 9.0 : 9.0 / 16.0
        let minimum = landscape ? landscapeMin : portraitMin
        let chrome = win.frame.height - content.height
        var height = max(content.height, minimum.height)
        height = min(height, visible.height - chrome)
        var width = (height * ratio).rounded()
        if width > visible.width {
            width = visible.width
            height = (width / ratio).rounded()
        }
        let size = win.frameRect(forContentRect: NSRect(x: 0, y: 0, width: width, height: height)).size
        var origin = NSPoint(x: win.frame.midX - size.width / 2, y: win.frame.midY - size.height / 2)
        origin.x = min(max(origin.x, visible.minX), visible.maxX - size.width)
        origin.y = min(max(origin.y, visible.minY), visible.maxY - size.height)
        let frame = NSRect(origin: origin, size: size)
        if frame != win.frame { win.setFrame(frame, display: true, animate: animate) }
    }

    /// Window › Tall / Wide: a size for the screen, centred.
    private func setShape(_ win: NSWindow, landscape: Bool, animate: Bool) {
        guard let visible = (win.screen ?? NSScreen.main)?.visibleFrame else { return }
        let height = landscape ? visible.width * 0.8 * 9 / 16 : visible.height * 0.85
        let width = landscape ? visible.width * 0.8 : height * 9 / 16
        let size = win.frameRect(forContentRect: NSRect(x: 0, y: 0, width: width, height: height)).size
        let origin = NSPoint(x: visible.midX - size.width / 2, y: visible.midY - size.height / 2)
        win.setFrame(NSRect(origin: origin, size: size), display: true, animate: animate)
        snap(win, landscape: landscape, animate: animate)
    }

    @objc private func makeTall() {
        openWindow()
        if let window { setShape(window, landscape: false, animate: true) }
    }

    @objc private func makeWide() {
        openWindow()
        if let window { setShape(window, landscape: true, animate: true) }
    }

    // MARK: web view

    /// Links away from the app open in the default browser, not in the window.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, let scheme = url.scheme, ["http", "https"].contains(scheme),
           url.host != "127.0.0.1", url.host != "localhost" {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    /// window.open(…) from the page: the default browser too.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.runModal()
        completionHandler()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    /// The page's own navigation (window.fp, set by the app's root layout).
    private func go(_ path: String) {
        openWindow()
        webView?.evaluateJavaScript("window.fp && window.fp.go('\(path)')")
    }

    @objc private func goToday() { go("/") }
    @objc private func goHabits() { go("/habits") }
    @objc private func goJournal() { go("/journal") }
    @objc private func goReview() { go("/review") }
    @objc private func goSettings() { go("/settings") }
    @objc private func goBack() {
        webView?.evaluateJavaScript("window.fp && window.fp.back()")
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
        appMenu.addItem(withTitle: "Settings…", action: #selector(goSettings), keyEquivalent: ",").target = self
        appMenu.addItem(.separator())
        let appQuit = appMenu.addItem(withTitle: "Quit Focus Protocol", action: #selector(quit), keyEquivalent: "q")
        appQuit.target = self
        quitItems.append(appQuit)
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

        let viewItem = NSMenuItem()
        let view = NSMenu(title: "View")
        view.addItem(withTitle: "Today", action: #selector(goToday), keyEquivalent: "1").target = self
        view.addItem(withTitle: "Habits", action: #selector(goHabits), keyEquivalent: "2").target = self
        view.addItem(withTitle: "Journal", action: #selector(goJournal), keyEquivalent: "3").target = self
        view.addItem(withTitle: "Review", action: #selector(goReview), keyEquivalent: "4").target = self
        view.addItem(.separator())
        view.addItem(withTitle: "Back", action: #selector(goBack), keyEquivalent: "[").target = self
        viewItem.submenu = view
        main.addItem(viewItem)

        let windowItem = NSMenuItem()
        let windowMenu = NSMenu(title: "Window")
        let tall = windowMenu.addItem(withTitle: "Tall (9:16)", action: #selector(makeTall), keyEquivalent: "p")
        tall.keyEquivalentModifierMask = [.command, .option]
        tall.target = self
        let wide = windowMenu.addItem(withTitle: "Wide (16:9)", action: #selector(makeWide), keyEquivalent: "l")
        wide.keyEquivalentModifierMask = [.command, .option]
        wide.target = self
        windowMenu.addItem(.separator())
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
        mediaTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.pollMedia() }
        reportFront()
    }

    @objc private func appActivated(_ note: Notification) {
        guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
        lastTab = nil
        report(app, tab: tabs(of: app, frontOnly: true).first)
    }

    private func reportFront() {
        lastTab = nil
        guard let app = NSWorkspace.shared.frontmostApplication else { return }
        report(app, tab: tabs(of: app, frontOnly: true).first)
    }

    private func pollBrowser() {
        guard !away, let app = NSWorkspace.shared.frontmostApplication,
              browserTabs[app.bundleIdentifier ?? ""] != nil else { return }
        let tab = tabs(of: app, frontOnly: true).first ?? Tab()
        if tab != lastTab { report(app, tab: tab) }
    }

    /// Each window's active tab, front window first (or just the front one). None for a
    /// browser with no windows, or for an app that isn't a browser.
    private func tabs(of app: NSRunningApplication, frontOnly: Bool) -> [Tab] {
        guard let id = app.bundleIdentifier, let tab = browserTabs[id] else { return [] }
        let source = """
            tell application id "\(id)"
              set out to {}
              repeat with w in windows
                set end of out to {URL of \(tab) of w, \(privateTest(id))}
                \(frontOnly ? "exit repeat" : "")
              end repeat
              return out
            end tell
            """
        var error: NSDictionary?
        let list = NSAppleScript(source: source)?.executeAndReturnError(&error)
        // -1743: not allowed (System Settings › Privacy & Security › Automation). Its sites can't
        // be blocked until it is: the Blocking screen says so.
        let code = error?[NSAppleScript.errorNumber] as? Int
        let allowed = code != -1743
        if code == nil || code == -1743, automation[id] != allowed {
            automation[id] = allowed
            post("api/blocker/automation", ["id": id, "name": app.localizedName ?? id, "allowed": allowed])
        }
        guard let list, list.numberOfItems > 0 else { return [] }
        return (1...list.numberOfItems).map { i in
            let item = list.atIndex(i)
            return Tab(url: item?.atIndex(1)?.stringValue, isPrivate: item?.atIndex(2)?.booleanValue ?? false)
        }
    }

    private func report(_ app: NSRunningApplication, tab: Tab?) {
        guard let id = app.bundleIdentifier, id != Bundle.main.bundleIdentifier else { return }
        lastTab = tab
        var body: [String: Any] = ["kind": "app", "app": id, "name": app.localizedName ?? id]
        if browserTabs[id] != nil {
            body["browser"] = true
            if let url = tab?.url { body["url"] = url }
            if tab?.isPrivate == true { body["private"] = true }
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
            lastTab = Tab(url: page, isPrivate: lastTab?.isPrivate ?? false)
        } else {
            app.hide()
            openWindow()
            if let url = URL(string: page) { webView?.load(URLRequest(url: url)) }
        }
    }

    // MARK: media: watching without touching anything

    /// Browsers holding a "playing" power assertion: Chromium's "Video Wake Lock" and "Playing
    /// audio", Safari's display-sleep assertion while a video plays.
    private func playingPids() -> Set<pid_t> {
        var unmanaged: Unmanaged<CFDictionary>?
        guard IOPMCopyAssertionsByProcess(&unmanaged) == kIOReturnSuccess,
              let byPid = unmanaged?.takeRetainedValue() as? [NSNumber: [[String: Any]]] else { return [] }
        var pids = Set<pid_t>()
        for (pid, assertions) in byPid {
            let playing = assertions.contains { a in
                let type = a[kIOPMAssertionTypeKey] as? String ?? ""
                let name = a[kIOPMAssertionNameKey] as? String ?? ""
                return name.contains("Video Wake Lock") || name.contains("Playing audio")
                    || type == kIOPMAssertionTypePreventUserIdleDisplaySleep
                    || type == kIOPMAssertionTypeNoDisplaySleep
            }
            if playing { pids.insert(pid.int32Value) }
        }
        return pids
    }

    private func pollMedia() {
        let pids = playingPids()
        let browser = NSWorkspace.shared.runningApplications.first {
            browserTabs[$0.bundleIdentifier ?? ""] != nil && pids.contains($0.processIdentifier)
        }
        let playing = browser != nil
        // Quiet when nothing plays and nothing did.
        guard playing || mediaPlaying else { return }
        mediaPlaying = playing
        var body: [String: Any] = ["playing": playing]
        if let browser, let id = browser.bundleIdentifier {
            body["app"] = id
            body["name"] = browser.localizedName ?? id
            let tabs = tabs(of: browser, frontOnly: false)
            body["urls"] = tabs.map { $0.url ?? "" }
            body["private"] = tabs.map(\.isPrivate)
        }
        post("api/media", body) { [weak self] answer in
            guard let block = answer?["block"] as? [String: Any], let page = block["page"] as? String,
                  let window = block["window"] as? Int, let browser else { return }
            DispatchQueue.main.async { self?.enforceMedia(browser, window: window, page: page) }
        }
    }

    /// A blocked site playing in some window: that window's tab goes to the block page.
    private func enforceMedia(_ app: NSRunningApplication, window: Int, page: String) {
        guard let id = app.bundleIdentifier, let tab = browserTabs[id] else { return }
        let source = "tell application id \"\(id)\" to set URL of \(tab) of window \(window) to \"\(page)\""
        var error: NSDictionary?
        NSAppleScript(source: source)?.executeAndReturnError(&error)
    }

    private func checkIdle() {
        guard let any = CGEventType(rawValue: UInt32.max) else { return }
        // Watching a video isn't being away, however long nothing is touched.
        let idle = mediaPlaying ? 0 : CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: any)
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
        if service.status == .enabled && strictLocked {
            NSSound.beep()
            return
        }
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
        NSApp.terminate(nil)
    }

    /// SIGTERM (`kill`, logout's last step): always quits, Strict or not.
    private func forceQuit() {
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
