// Draws the menu-bar mark (src-tauri/icons/tray.png) from the app's white record mark, the
// Android monochrome icon: cut to its shape, 16 pt tall with a point of air, at 2x. It is a
// template image on the Mac: the system colours it for the menu bar.
//   cd apps/desktop && swift scripts/make-tray-icon.swift \
//     ../mobile/assets/android-icon-monochrome.png src-tauri/icons/tray.png
import AppKit

let arguments = CommandLine.arguments
guard arguments.count == 3,
  let source = NSImage(contentsOfFile: arguments[1])?.cgImage(forProposedRect: nil, context: nil, hints: nil)
else {
  print("usage: make-tray-icon.swift <white mark.png> <tray.png>")
  exit(1)
}

// Where the mark is in its square: the smallest box around what is not transparent.
let width = source.width
let height = source.height
var pixels = [UInt8](repeating: 0, count: width * height * 4)
guard
  let reader = CGContext(
    data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
    space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
else { exit(1) }
reader.draw(source, in: CGRect(x: 0, y: 0, width: width, height: height))
var box = (minX: width, minY: height, maxX: 0, maxY: 0)
for y in 0..<height {
  for x in 0..<width where pixels[(y * width + x) * 4 + 3] > 20 {
    box = (min(box.minX, x), min(box.minY, y), max(box.maxX, x), max(box.maxY, y))
  }
}
guard
  let mark = source.cropping(
    to: CGRect(x: box.minX, y: box.minY, width: box.maxX - box.minX + 1, height: box.maxY - box.minY + 1))
else { exit(1) }

let ratio = Double(mark.width) / Double(mark.height)
do {
  let scale = 2
  let markHeight = 16 * scale
  let markWidth = Int((ratio * Double(markHeight)).rounded())
  guard
    let canvas = CGContext(
      data: nil, width: markWidth + 2 * scale, height: 18 * scale, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
  else { exit(1) }
  canvas.interpolationQuality = .high
  canvas.draw(mark, in: CGRect(x: scale, y: scale, width: markWidth, height: markHeight))
  guard let image = canvas.makeImage(),
    let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
  else { exit(1) }
  do {
    try png.write(to: URL(fileURLWithPath: arguments[2]))
  } catch {
    print("could not write: \(error)")
    exit(1)
  }
}
