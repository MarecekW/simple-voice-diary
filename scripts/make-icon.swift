// Draws the app icons: the record key from the deck, made square. A red face with a white
// dot, a dark edge all round and the darker wall along the bottom, exactly as `hardSurface`
// draws the key in apps/mobile/src/components/ui/button.tsx. Colours and proportions are
// read from packages/tokens/tokens.json, so the icons cannot drift from the key.
//
// Usage, from anywhere: swift scripts/make-icon.swift
// Writes the app icons into apps/mobile/assets; the desktop app's are made from `icon.png`
// (`npm run icons -w desktop`). Run it again after changing the record colours, the wall or
// the block radius in the tokens.
import AppKit

// The record key's height in the app, made square, in points.
let keySide: CGFloat = 44
let keyBorder: CGFloat = 1
let keyDot: CGFloat = 16

let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
let tokensURL = root.appendingPathComponent("packages/tokens/tokens.json")
let tokens = try! JSONSerialization.jsonObject(with: Data(contentsOf: tokensURL)) as! [String: Any]

func number(_ group: String, _ name: String) -> CGFloat {
    CGFloat(((tokens[group] as! [String: Any])[name] as! NSNumber).doubleValue)
}

func color(_ name: String) -> NSColor {
    let entry = (tokens["color"] as! [String: Any])[name] as! [String: Any]
    let hex = UInt32((entry["light"] as! String).dropFirst(), radix: 16)!
    return NSColor(
        srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
        blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
}

/// Everything is drawn on a 1024-unit canvas, whatever the size of the file.
let canvas: CGFloat = 1024

/// The key with its side `side`, centred on the canvas. `silhouette` draws it in white with
/// the dot cut out, for Android's themed (monochrome) icon, where only the shape counts.
func drawKey(side: CGFloat, silhouette: Bool = false) {
    let key = NSRect(x: (canvas - side) / 2, y: (canvas - side) / 2, width: side, height: side)
    let scale = side / keySide
    let border = keyBorder * scale
    let wall = number("size", "hardWall") * scale
    let radius = number("radius", "block") * scale
    let dot = keyDot * scale

    // The edge and the wall are one colour: the whole key first, then the face on top of it.
    (silhouette ? NSColor.white : color("recordEdge")).setFill()
    NSBezierPath(roundedRect: key, xRadius: radius, yRadius: radius).fill()

    let face = NSRect(
        x: key.minX + border, y: key.minY + wall,
        width: key.width - 2 * border, height: key.height - border - wall)
    if !silhouette {
        color("record").setFill()
        NSBezierPath(roundedRect: face, xRadius: radius - border, yRadius: radius - border).fill()
    }

    // The dot sits in the middle of the face, not of the key, as in the app.
    if silhouette { NSGraphicsContext.current!.compositingOperation = .clear }
    color("onRecord").setFill()
    NSBezierPath(
        ovalIn: NSRect(x: face.midX - dot / 2, y: face.midY - dot / 2, width: dot, height: dot)
    ).fill()
}

func write(_ path: String, pixels: Int, draw: () -> Void) {
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let transform = NSAffineTransform()
    transform.scale(by: CGFloat(pixels) / canvas)
    transform.concat()
    draw()
    NSGraphicsContext.restoreGraphicsState()
    let url = root.appendingPathComponent(path)
    try! FileManager.default.createDirectory(
        at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try! rep.representation(using: .png, properties: [:])!.write(to: url)
}

// macOS icon grid: an 824-unit tile centred on the 1024-unit canvas.
let macSide: CGFloat = 824
// Android cuts the icon to a shape of its own choosing and promises only the middle circle,
// 66 of 108 dp across. The key is sized so that its corners stay inside that circle.
let androidSide: CGFloat = 450

write("apps/mobile/assets/icon.png", pixels: 1024) { drawKey(side: macSide) }
write("apps/mobile/assets/android-icon-foreground.png", pixels: 1024) {
    drawKey(side: androidSide)
}
write("apps/mobile/assets/android-icon-monochrome.png", pixels: 1024) {
    drawKey(side: androidSide, silhouette: true)
}
