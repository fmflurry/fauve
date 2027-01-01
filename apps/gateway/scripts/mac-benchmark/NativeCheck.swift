import AppKit
import ApplicationServices

enum GuardError: Error { case problem(String) }
func require(_ yes: Bool, _ why: String) throws {
  if !yes { throw GuardError.problem(why) }
}
func value(_ el: AXUIElement, _ key: String) -> CFTypeRef? {
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(el, key as CFString, &v) == .success else { return nil }
  return v
}
func child(_ parent: AXUIElement, _ attr: String) throws -> AXUIElement {
  guard let v = value(parent, attr), CFGetTypeID(v) == AXUIElementGetTypeID() else {
    throw GuardError.problem("no " + attr)
  }
  return v as! AXUIElement
}
func role(_ el: AXUIElement) -> String { value(el, "AXRole") as? String ?? "" }
func processID(_ el: AXUIElement) -> pid_t {
  var pid: pid_t = -1
  AXUIElementGetPid(el, &pid)
  return pid
}
func children(_ el: AXUIElement) -> [AXUIElement] {
  value(el, "AXChildren") as? [AXUIElement] ?? []
}
func rect(_ el: AXUIElement, _ loc: Int) throws -> CGRect {
  var r = CFRange(location: loc, length: 1)
  var v: CFTypeRef?
  let arg = AXValueCreate(.cfRange, &r)!
  guard
    AXUIElementCopyParameterizedAttributeValue(el, "AXBoundsForRange" as CFString, arg, &v)
      == .success, let raw = v
  else { throw GuardError.problem("missing glyph bounds") }
  var box = CGRect.zero
  try require(AXValueGetValue(raw as! AXValue, .cgRect, &box), "invalid glyph bounds")
  return box
}
let system = AXUIElementCreateSystemWide()
var bound: pid_t = 0
var pinnedArea: AXUIElement?
func handle(_ q: [String: Any]) throws -> [String: Any] {
  let op = q["op"] as? String ?? "check"
  try require(AXIsProcessTrusted(), "missing AX permission")
  RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.001))
  guard let active = NSWorkspace.shared.frontmostApplication,
    active.bundleIdentifier != "com.apple.loginwindow"
  else { throw GuardError.problem("no active desktop") }
  let app = AXUIElementCreateApplication(active.processIdentifier)
  var ref: CFTypeRef?
  let axerr = AXUIElementCopyAttributeValue(app, kAXFrontmostAttribute as CFString, &ref)
  if op == "probe" {
    try require(
      CGDisplayBounds(CGMainDisplayID()) == CGRect(x: 0, y: 0, width: 2560, height: 1440),
      "unsupported display")
    return [
      "hasApplication": true, "trusted": true, "focused": active.isActive,
      "front": ref as? Bool ?? false, "errorCode": axerr.rawValue,
      "capture": CGPreflightScreenCaptureAccess(),
    ]
  }
  let pid = processID(app)
  let kind = q["app"] as! String
  let ids = [
    "preview": "com.apple.Preview", "script": "com.apple.ScriptEditor2",
    "text": "com.apple.TextEdit", "numbers": "com.apple.iWork.Numbers",
  ]
  guard let bundle = ids[kind] else { throw GuardError.problem("unknown app") }
  let candidates = NSRunningApplication.runningApplications(withBundleIdentifier: bundle)
  if op == "free" { return ["free": candidates.isEmpty] }
  try require(candidates.count == 1, "wrong process count")
  try require(active.isActive && (ref as? Bool == true), "test app not in front")
  try require(
    NSRunningApplication(processIdentifier: pid)?.bundleIdentifier == bundle, "test app lost focus")
  let window = try child(app, "AXFocusedWindow")
  let title = value(window, "AXTitle") as? String ?? ""
  let token = q["token"] as! String
  try require(token.hasPrefix("FauveTest-") && title.contains(token), "wrong window")
  if bound == 0 { bound = pid }
  try require(pid == bound && pid > 1, "process changed")
  try require(
    role(window) == "AXWindow" && (value(window, "AXModal") as? Bool != true), "unexpected dialog")
  let masks: CGEventFlags = [.maskCommand, .maskAlternate, .maskControl, .maskShift]
  try require(
    CGEventSource.flagsState(.combinedSessionState).intersection(masks).isEmpty
      && !CGEventSource.buttonState(.combinedSessionState, button: .left)
      && !CGEventSource.buttonState(.combinedSessionState, button: .right), "physical input active")
  let display = CGDisplayBounds(CGMainDisplayID())
  try require(display == CGRect(x: 0, y: 0, width: 2560, height: 1440), "display changed")
  let windows = value(app, "AXWindows") as? [AXUIElement] ?? []
  try require(
    windows.count == 1 && !children(window).contains { role($0) == "AXSheet" },
    "extra windows or sheet")
  if let file = value(window, "AXDocument") as? String, file.hasPrefix("file:") {
    try require(
      URL(string: file)?.standardizedFileURL.path == q["file"] as? String, "wrong document")
  }
  for i in 0...127 {
    try require(!CGEventSource.keyState(.hidSystemState, key: CGKeyCode(i)), "physical key held")
  }
  var out: [String: Any] = ["pid": pid, "width": display.width, "height": display.height]
  out["bounds"] = box(window)
  if op == "finish" {
    try require(value(window, "AXEdited") as? Bool != true, "unsaved test file")
    try require(candidates[0].terminate(), "cannot close scratch app")
    return ["done": true]
  }
  let focus = try child(app, "AXFocusedUIElement")
  let focused = role(focus)
  out["focus"] = focused
  out["edited"] = value(window, "AXEdited") as? Bool ?? false
  if kind == "numbers" {
    guard let split = children(window).first(where: { role($0) == "AXSplitGroup" }),
      let canvas = children(split).first(where: { role($0) == "AXScrollArea" })
    else { throw GuardError.problem("no canvas") }
    let b = box(canvas)
    out["canvas"] = b
    if op == "target" {
      try require(
        b.count == 4 && b[2] >= 600 && b[3] >= 420 && focused == "AXScrollArea",
        "bad sheet geometry")
      let x = (q["x"] as! Int) * 2
      let y = (q["y"] as! Int) * 2
      try require(abs(x - b[0] - 252) <= 8 && abs(y - b[1] - 212) <= 8, "unexpected cell")
      var hit: AXUIElement?
      try require(
        AXUIElementCopyElementAtPosition(system, Float(x), Float(y), &hit) == .success && hit != nil
          && processID(hit!) == pid && CFEqual(hit!, canvas), "cell is occluded")
    }
  }
  if kind == "numbers" {
    let labels = children(window) + children(window).flatMap { children($0) }
    out["cells"] = labels.compactMap { el -> String? in
      guard role(el) == "AXStaticText" else { return nil }
      for key in ["AXValue", "AXTitle", "AXDescription"] {
        if let v = value(el, key) as? String,
          let r = v.range(of: "^[A-H](?:[1-9]|1[01])_[0-9]{3}", options: .regularExpression)
        {
          return String(v[r])
        }
      }
      return nil
    }
  }
  if kind == "preview" {
    let pages = children(window).flatMap { children($0) }.filter { role($0) == "AXScrollArea" }
      .flatMap { children($0) }.flatMap { children($0) }.filter { role($0) == "AXPage" }
    out["pages"] = pages.map { box($0) }
  }
  if op == "window" { return out }
  if kind == "text" || kind == "script" {
    try require(focused == "AXTextArea", "no focused document")
    if let pinned = pinnedArea { try require(CFEqual(pinned, focus), "editor focus moved") }
    if op == "prepare" { pinnedArea = focus }
    guard let content = value(focus, "AXValue") as? String else {
      throw GuardError.problem("no text")
    }
    if op == "save" {
      let menu = try child(app, "AXMenuBar")
      for item in children(menu) {
        for group in children(item) {
          for command in children(group) {
            if (value(command, "AXMenuItemCmdChar") as? String)?.lowercased() == "s",
              (value(command, "AXMenuItemCmdModifiers") as? Int ?? -1) == 0
            {
              if value(command, "AXEnabled") as? Bool == true {
                try require(
                  AXUIElementPerformAction(command, "AXPress" as CFString) == .success,
                  "save failed")
              }
              return ["saved": true]
            }
          }
        }
      }
      throw GuardError.problem("no Save menu")
    }
    if op == "prepare" {
      try require(content == q["initial"] as? String, "initial text mismatch")
      var selection = CFRange(location: q["start"] as! Int, length: q["length"] as! Int)
      let v = AXValueCreate(.cfRange, &selection)!
      try require(
        AXUIElementSetAttributeValue(focus, "AXSelectedTextRange" as CFString, v) == .success,
        "selection refused")
    }
    if let expected = q["expected"] as? String { out["match"] = expected == content }
    if let raw = value(focus, "AXSelectedTextRange") {
      var s = CFRange()
      if AXValueGetValue(raw as! AXValue, .cfRange, &s) {
        out["pos"] = s.location
        out["selected"] = s.length
      }
    }
    if !content.isEmpty, let first = try? rect(focus, 0),
      let last = try? rect(focus, content.utf16.count - 1)
    {
      let whole = first.union(last)
      out["line"] = [Int(whole.minX), Int(whole.minY), Int(whole.width), Int(whole.height)]
    }
  }
  return out
}
func box(_ el: AXUIElement) -> [Int] {
  guard let rawPos = value(el, "AXPosition"), let rawSize = value(el, "AXSize") else { return [] }
  var pos = CGPoint.zero
  var size = CGSize.zero
  guard CFGetTypeID(rawPos) == AXValueGetTypeID(), CFGetTypeID(rawSize) == AXValueGetTypeID(),
    AXValueGetValue(rawPos as! AXValue, .cgPoint, &pos),
    AXValueGetValue(rawSize as! AXValue, .cgSize, &size)
  else { return [] }
  return [Int(pos.x), Int(pos.y), Int(size.width), Int(size.height)]
}
while let line = readLine() {
  var answer: [String: Any]
  do {
    let q = try JSONSerialization.jsonObject(with: Data(line.utf8)) as! [String: Any]
    answer = try handle(q)
  } catch { answer = ["error": String(describing: error)] }
  let bytes = try! JSONSerialization.data(withJSONObject: answer)
  FileHandle.standardOutput.write(bytes + Data([10]))
}
