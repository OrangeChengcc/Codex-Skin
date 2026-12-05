import Cocoa
import WebKit

private let panelURL = URL(string: "http://127.0.0.1:9342/?native=1")!

final class DragView: NSView {
    override func mouseDown(with event: NSEvent) {
        window?.performDrag(with: event)
    }

    override var mouseDownCanMoveWindow: Bool { true }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, NSWindowDelegate {
    private let frameDefaultsKey = "CodexSkinPanelFrame"
    private var window: NSPanel!
    private var webView: WKWebView!
    private var retryItem: DispatchWorkItem?
    private var statusItem: NSStatusItem!
    private var statusMenu: NSMenu!

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        buildMenu()
        buildStatusItem()
        buildPanel()
        loadPanel()
        showPanel()
    }

    private func buildPanel() {
        let configuration = WKWebViewConfiguration()
        configuration.preferences.setValue(true, forKey: "developerExtrasEnabled")

        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        if #available(macOS 12.0, *) {
            webView.underPageBackgroundColor = NSColor(calibratedRed: 0.02, green: 0.027, blue: 0.047, alpha: 1)
        }

        window = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 1040, height: 760),
            styleMask: [.titled, .closable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.title = "Codex Skin"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = true
        window.backgroundColor = NSColor(calibratedRed: 0.02, green: 0.027, blue: 0.047, alpha: 1)
        window.minSize = NSSize(width: 820, height: 620)
        window.isReleasedWhenClosed = false
        window.collectionBehavior = [.canJoinAllSpaces]
        window.delegate = self

        let contentFrame = window.contentRect(forFrameRect: window.frame)
        let container = NSView(frame: NSRect(origin: .zero, size: contentFrame.size))
        container.autoresizingMask = [.width, .height]
        webView.frame = container.bounds
        webView.autoresizingMask = [.width, .height]
        container.addSubview(webView)

        let dragView = DragView(
            frame: NSRect(
                x: 0,
                y: max(0, container.bounds.height - 70),
                width: max(0, container.bounds.width - 260),
                height: 70
            )
        )
        dragView.autoresizingMask = [.width, .minYMargin]
        container.addSubview(dragView)

        window.contentView = container

        if let saved = UserDefaults.standard.string(forKey: frameDefaultsKey) {
            let frame = NSRectFromString(saved)
            let isOnScreen = NSScreen.screens.contains { $0.visibleFrame.intersects(frame) }
            if frame.width >= 820, frame.height >= 620, isOnScreen {
                window.setFrame(frame, display: false)
            } else {
                window.setFrame(defaultPanelFrame(), display: false)
            }
        } else {
            window.setFrame(defaultPanelFrame(), display: false)
        }
    }

    private func buildStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = statusItem.button {
            button.image = NSImage(systemSymbolName: "sparkles", accessibilityDescription: "Codex Skin")
            button.image?.isTemplate = true
            button.toolTip = "Codex Skin"
            button.target = self
            button.action = #selector(statusItemClicked(_:))
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
        }

        statusMenu = NSMenu()
        let panelItem = NSMenuItem(title: "打开控制面板", action: #selector(showPanelAction), keyEquivalent: "")
        panelItem.target = self
        statusMenu.addItem(panelItem)

        let codexItem = NSMenuItem(title: "打开 Codex", action: #selector(openCodex), keyEquivalent: "")
        codexItem.target = self
        statusMenu.addItem(codexItem)

        statusMenu.addItem(.separator())
        let quitItem = NSMenuItem(title: "退出 Codex Skin", action: #selector(quitApp), keyEquivalent: "q")
        quitItem.target = self
        statusMenu.addItem(quitItem)
    }

    @objc private func statusItemClicked(_ sender: Any?) {
        if NSApp.currentEvent?.type == .rightMouseUp {
            showStatusMenu()
        } else {
            togglePanel()
        }
    }

    private func showStatusMenu() {
        guard let button = statusItem.button else { return }
        statusMenu.popUp(
            positioning: nil,
            at: NSPoint(x: 0, y: button.bounds.height + 4),
            in: button
        )
    }

    @objc private func showPanelAction() {
        showPanel()
    }

    @objc private func openCodex() {
        if let codex = NSRunningApplication.runningApplications(withBundleIdentifier: "com.openai.codex").first {
            codex.activate(options: [.activateIgnoringOtherApps])
        } else {
            NSWorkspace.shared.open(URL(fileURLWithPath: "/Applications/ChatGPT.app"))
        }
    }

    @objc private func quitApp() {
        NSApp.terminate(nil)
    }

    private func showPanel() {
        ensurePanelVisible()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func togglePanel() {
        if window.isVisible && window.isKeyWindow {
            window.orderOut(nil)
        } else {
            showPanel()
        }
    }

    private func defaultPanelFrame() -> NSRect {
        guard let screen = NSScreen.main else { return window.frame }
        let visible = screen.visibleFrame
        let size = window.frame.size
        let x = max(visible.minX + 12, visible.maxX - size.width - 16)
        let y = max(visible.minY + 12, visible.maxY - size.height - 12)
        return NSRect(origin: NSPoint(x: x, y: y), size: size)
    }

    private func ensurePanelVisible() {
        let frame = window.frame
        let isOnScreen = NSScreen.screens.contains { $0.visibleFrame.intersects(frame) }
        if !isOnScreen {
            window.setFrame(defaultPanelFrame(), display: false)
        }
    }

    func windowDidMove(_ notification: Notification) {
        UserDefaults.standard.set(NSStringFromRect(window.frame), forKey: frameDefaultsKey)
    }

    func windowDidResize(_ notification: Notification) {
        UserDefaults.standard.set(NSStringFromRect(window.frame), forKey: frameDefaultsKey)
    }

    private func buildMenu() {
        let mainMenu = NSMenu()
        let appItem = NSMenuItem()
        mainMenu.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(
            withTitle: "关于 Codex Skin",
            action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
            keyEquivalent: ""
        )
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "隐藏 Codex Skin", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "退出 Codex Skin", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu

        let editItem = NSMenuItem()
        mainMenu.addItem(editItem)
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu

        NSApp.mainMenu = mainMenu
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showPanel()
        return true
    }

    private func loadPanel() {
        webView.load(URLRequest(url: panelURL))
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        retryItem?.cancel()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showOffline("没有连上皮肤服务。先运行项目里的 launch.command，或点下面的按钮启动。")
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showOffline("页面加载失败：\(error.localizedDescription)")
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url, url.scheme == "codexskin" else {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        switch url.host {
        case "start":
            startService()
        case "retry":
            loadPanel()
        default:
            loadPanel()
        }
    }

    private func startService() {
        let project = projectDirectory()
        let script = project.appendingPathComponent("panel/start-service.command")
        guard FileManager.default.isExecutableFile(atPath: script.path) else {
            showOffline("找不到启动脚本：\(script.path)")
            return
        }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/zsh")
        process.arguments = [script.path]
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
        } catch {
            showOffline("启动失败：\(error.localizedDescription)")
            return
        }
        showOffline("正在启动皮肤服务…", waiting: true)
        let item = DispatchWorkItem { [weak self] in self?.loadPanel() }
        retryItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.0, execute: item)
    }

    private func projectDirectory() -> URL {
        if let resource = Bundle.main.resourceURL?.appendingPathComponent("project-path.txt"),
           let text = try? String(contentsOf: resource, encoding: .utf8) {
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                return URL(fileURLWithPath: trimmed)
            }
        }
        return Bundle.main.bundleURL.deletingLastPathComponent()
    }

    private func showOffline(_ message: String, waiting: Bool = false) {
        let title = waiting ? "正在连接" : "皮肤服务未启动"
        let actions = waiting
            ? "<div class=\"spin\"></div>"
            : "<div class=\"row\"><a href=\"codexskin://retry\">重试</a><a class=\"primary\" href=\"codexskin://start\">启动皮肤服务</a></div>"
        let html = """
        <!doctype html>
        <html lang="zh-CN"><head><meta charset="utf-8">
        <style>
          :root { color-scheme: dark; }
          * { box-sizing: border-box; }
          body {
            margin: 0; min-height: 100vh; display: grid; place-items: center;
            background:
              radial-gradient(700px 420px at 20% -10%, rgba(90,140,255,.2), transparent 65%),
              radial-gradient(700px 420px at 90% 10%, rgba(167,139,250,.14), transparent 65%),
              #05070c;
            color: #eef2f8; font-family: -apple-system, "PingFang SC", sans-serif;
            -webkit-font-smoothing: antialiased;
          }
          .card {
            width: min(440px, 82vw); padding: 30px 30px 26px; text-align: center;
            border: 1px solid rgba(255,255,255,.09); border-radius: 20px;
            background: rgba(255,255,255,.04); backdrop-filter: blur(24px);
            box-shadow: 0 30px 80px rgba(0,0,0,.45);
          }
          .mark {
            width: 46px; height: 46px; margin: 0 auto 17px; display: grid; place-items: center;
            border-radius: 14px; font-size: 21px; color: #071018;
            background: linear-gradient(135deg, #8ad8ff, #a78bfa);
            box-shadow: 0 12px 34px rgba(120,170,255,.28);
          }
          h1 { margin: 0 0 9px; font-size: 17px; font-weight: 640; }
          p { margin: 0 0 22px; font-size: 12.5px; line-height: 1.65; color: #8d97a8; }
          .row { display: flex; justify-content: center; gap: 10px; }
          a {
            display: inline-block; padding: 9px 15px; border-radius: 9px; text-decoration: none;
            font-size: 12px; color: #dbe6f7; border: 1px solid rgba(255,255,255,.12);
            background: rgba(255,255,255,.045);
          }
          a.primary { color: #071018; border: 0; background: linear-gradient(135deg, #8ad8ff, #a78bfa); }
          .spin {
            width: 18px; height: 18px; margin: 0 auto 18px; border-radius: 50%;
            border: 2px solid rgba(255,255,255,.2); border-top-color: #fff;
            animation: spin .8s linear infinite;
          }
          @keyframes spin { to { transform: rotate(360deg); } }
        </style></head>
        <body><div class="card">
          <div class="mark">✦</div>
          <h1>\(title)</h1>
          <p>\(message)</p>
          \(actions)
        </div></body></html>
        """
        webView.loadHTMLString(html, baseURL: URL(string: "http://127.0.0.1:9342/"))
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
