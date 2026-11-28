// Photographs one app's window, and nothing else on the screen, for looking at the desktop
// app without the rest of the screen. Needs the terminal to be allowed to record the screen.
//
//   swift apps/desktop/scripts/shot.swift "<app name>" <out.png>
import CoreGraphics
import Foundation

let arguments = CommandLine.arguments
guard arguments.count == 3 else {
  FileHandle.standardError.write(Data("usage: shot.swift <app name> <out.png>\n".utf8))
  exit(2)
}
let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
let windows = (list as? [[String: Any]] ?? []).filter {
  ($0[kCGWindowOwnerName as String] as? String) == arguments[1]
    && ($0[kCGWindowLayer as String] as? Int) == 0
}
// The largest of its windows: the diary, not a panel beside it.
let area = { (window: [String: Any]) -> Double in
  let bounds = window[kCGWindowBounds as String] as? [String: Double] ?? [:]
  return (bounds["Width"] ?? 0) * (bounds["Height"] ?? 0)
}
guard let window = windows.max(by: { area($0) < area($1) }), let id = window[kCGWindowNumber as String] as? Int
else {
  FileHandle.standardError.write(Data("no window of \(arguments[1])\n".utf8))
  exit(1)
}
let capture = Process()
capture.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
capture.arguments = ["-x", "-o", "-l\(id)", arguments[2]]
try capture.run()
capture.waitUntilExit()
exit(capture.terminationStatus)
