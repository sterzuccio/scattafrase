// Original ScattaFrase application icon: a stylised wheel with a pointer, in the colours of shared/design-tokens.json.
// Usage: swift make-icon.swift <output.png>   (1024x1024). No third-party artwork is used.
import Cocoa

func hex(_ v: UInt32) -> NSColor { NSColor(srgbRed: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1) }
let size: CGFloat = 1024
let image = NSImage(size: NSSize(width: size, height: size))
image.lockFocus()
let ctx = NSGraphicsContext.current!.cgContext
// macOS icon grid: the plate is 824 px inside the 1024 canvas.
let plate = NSRect(x: 100, y: 100, width: 824, height: 824)
let path = NSBezierPath(roundedRect: plate, xRadius: 185, yRadius: 185)
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -14), blur: 28, color: NSColor.black.withAlphaComponent(0.45).cgColor)
hex(0x11162A).setFill(); path.fill()
ctx.restoreGState()
path.addClip()
NSGradient(colors: [hex(0x1B2347), hex(0x080B16)])!.draw(in: plate, angle: -70)
let center = CGPoint(x: 512, y: 500), radius: CGFloat = 300
let colors = [hex(0xF5C451), hex(0x35D4FF), hex(0xA875FF), hex(0x49D17D), hex(0xFF5C6C), hex(0xFF9F43), hex(0x35D4FF), hex(0xA875FF)]
for index in 0..<8 {
    let start = CGFloat(index) * 45 - 90 + 22.5, end = start + 45
    let slice = NSBezierPath()
    slice.move(to: center)
    slice.appendArc(withCenter: center, radius: radius, startAngle: start, endAngle: end)
    slice.close()
    colors[index].setFill(); slice.fill()
    hex(0x080B16).setStroke(); slice.lineWidth = 8; slice.stroke()
}
let ring = NSBezierPath(ovalIn: NSRect(x: center.x - radius - 14, y: center.y - radius - 14, width: 2 * radius + 28, height: 2 * radius + 28))
ring.lineWidth = 26; hex(0xF7F8FC).setStroke(); ring.stroke()
let hub = NSBezierPath(ovalIn: NSRect(x: center.x - 62, y: center.y - 62, width: 124, height: 124))
hex(0x080B16).setFill(); hub.fill()
let hubInner = NSBezierPath(ovalIn: NSRect(x: center.x - 38, y: center.y - 38, width: 76, height: 76))
hex(0xF5C451).setFill(); hubInner.fill()
// Pointer at the top.
let pointer = NSBezierPath()
pointer.move(to: CGPoint(x: 512, y: center.y + radius - 36))
pointer.line(to: CGPoint(x: 462, y: center.y + radius + 70))
pointer.line(to: CGPoint(x: 562, y: center.y + radius + 70))
pointer.close()
hex(0xF7F8FC).setFill(); pointer.fill()
hex(0x080B16).setStroke(); pointer.lineWidth = 8; pointer.stroke()
image.unlockFocus()
guard let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) else { exit(1) }
try png.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
