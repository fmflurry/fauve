import ApplicationServices
import CoreImage
import Foundation
import ScreenCaptureKit
import VideoToolbox

// stdout is length-prefixed binary video. stdin carries only gateway-validated
// CoreGraphics steps. EOF also releases a drag if the controller went away.
private func send(_ payload: Data, kind: UInt8) {
  var length = UInt32(payload.count + 1).bigEndian
  var packet = Data(bytes: &length, count: 4)
  packet.append(kind)
  packet.append(payload)
  do { try FileHandle.standardOutput.write(contentsOf: packet) } catch { exit(1) }
}

private func encoded(_ sample: CMSampleBuffer) {
  guard let block = sample.dataBuffer, let format = sample.formatDescription else { exit(2) }
  let attachments =
    CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[String: Any]]
  let key = attachments?.first?[kCMSampleAttachmentKey_NotSync as String] as? Bool != true
  let startCode: [UInt8] = [0, 0, 0, 1]
  var data = Data()
  // WebCodecs Annex B requires the parameter sets with every random access point.
  if key {
    for index in 0...1 {
      var bytes: UnsafePointer<UInt8>?
      var size = 0
      guard
        CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
          format, parameterSetIndex: index,
          parameterSetPointerOut: &bytes, parameterSetSizeOut: &size,
          parameterSetCountOut: nil, nalUnitHeaderLengthOut: nil) == noErr,
        let bytes
      else { exit(2) }
      data.append(contentsOf: startCode)
      data.append(bytes, count: size)
    }
  }
  var offset = 0
  while offset + 4 <= block.dataLength {
    var count: UInt32 = 0
    guard
      CMBlockBufferCopyDataBytes(block, atOffset: offset, dataLength: 4, destination: &count)
        == noErr
    else { exit(2) }
    let length = Int(count.bigEndian)
    offset += 4
    guard length > 0, offset + length <= block.dataLength else { exit(2) }
    data.append(contentsOf: startCode)
    let base = data.count
    data.count += length
    let status = data.withUnsafeMutableBytes { raw in
      CMBlockBufferCopyDataBytes(
        block, atOffset: offset, dataLength: length,
        destination: raw.baseAddress!.advanced(by: base))
    }
    guard status == noErr else { exit(2) }
    offset += length
  }
  send(data, kind: key ? 1 : 2)
}

private final class Capture: NSObject, SCStreamOutput, SCStreamDelegate {
  private var encoder: VTCompressionSession?
  private lazy var context = CIContext(options: [.cacheIntermediates: false])
  var usesJPEG: Bool { encoder == nil }

  init(width: Int, height: Int, jpeg: Bool) {
    super.init()
    if jpeg { return }
    guard
      VTCompressionSessionCreate(
        allocator: nil, width: Int32(width), height: Int32(height),
        codecType: kCMVideoCodecType_H264,
        encoderSpecification: [kVTVideoEncoderSpecification_EnableLowLatencyRateControl: true]
          as CFDictionary, imageBufferAttributes: nil,
        compressedDataAllocator: nil,
        outputCallback: { _, _, status, _, sample in
          guard status == noErr else { exit(2) }
          if let sample { encoded(sample) }
        }, refcon: nil, compressionSessionOut: &encoder) == noErr, let encoder
    else {
      self.encoder = nil
      return
    }
    let properties: [CFString: Any] = [
      kVTCompressionPropertyKey_RealTime: true,
      kVTCompressionPropertyKey_AllowFrameReordering: false,
      kVTCompressionPropertyKey_ProfileLevel: kVTProfileLevel_H264_ConstrainedBaseline_AutoLevel,
      kVTCompressionPropertyKey_ExpectedFrameRate: 30,
      kVTCompressionPropertyKey_MaxKeyFrameInterval: 30,
      kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration: 1,
      kVTCompressionPropertyKey_AverageBitRate: 6_000_000,
    ]
    guard VTSessionSetProperties(encoder, propertyDictionary: properties as CFDictionary) == noErr,
      VTCompressionSessionPrepareToEncodeFrames(encoder) == noErr
    else {
      VTCompressionSessionInvalidate(encoder)
      self.encoder = nil
      return
    }
  }

  func push(_ buffer: CVPixelBuffer, at time: CMTime) {
    if let encoder {
      guard
        VTCompressionSessionEncodeFrame(
          encoder, imageBuffer: buffer, presentationTimeStamp: time,
          duration: .invalid, frameProperties: nil, sourceFrameRefcon: nil, infoFlagsOut: nil)
          == noErr
      else { exit(2) }
    } else if let jpeg = context.jpegRepresentation(
      of: CIImage(cvPixelBuffer: buffer),
      colorSpace: CGColorSpaceCreateDeviceRGB(),
      options: [
        CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String):
          0.72
      ])
    {
      send(jpeg, kind: 3)
    }
  }

  func stream(
    _ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType
  ) {
    guard sample.isValid, let image = sample.imageBuffer,
      let info = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false)
        as? [[SCStreamFrameInfo: Any]],
      info.first?[.status] as? Int == SCFrameStatus.complete.rawValue
    else { return }
    push(image, at: sample.presentationTimeStamp)
  }

  func stream(_ stream: SCStream, didStopWithError error: Error) { exit(3) }

  func finish() {
    if let encoder {
      VTCompressionSessionCompleteFrames(encoder, untilPresentationTimeStamp: .invalid)
    }
  }
}

private struct Step: Decodable {
  let e: String
  let x, y: Double?
  let type, button, clicks, code, flags, dx, dy: Int?
  let text: String?

  func events(in bounds: CGRect, width: Int, height: Int) -> [CGEvent] {
    switch e {
    case "keyup":
      guard
        let event = CGEvent(
          keyboardEventSource: nil, virtualKey: CGKeyCode(code ?? 0), keyDown: false)
      else { return [] }
      event.flags = []
      return [event]
    case "mouseup":
      guard let at = CGEvent(source: nil)?.location,
        let event = CGEvent(
          mouseEventSource: nil, mouseType: button == 1 ? .rightMouseUp : .leftMouseUp,
          mouseCursorPosition: at, mouseButton: button == 1 ? .right : .left)
      else { return [] }
      event.flags = []
      return [event]
    case "mouse":
      let point = CGPoint(
        x: min(bounds.width - 1, (x ?? 0) * bounds.width / Double(width)),
        y: min(bounds.height - 1, (y ?? 0) * bounds.height / Double(height)))
      guard let kind = CGEventType(rawValue: UInt32(type ?? 5)),
        let event = CGEvent(
          mouseEventSource: nil, mouseType: kind, mouseCursorPosition: point,
          mouseButton: button == 1 ? .right : .left)
      else { return [] }
      // CoreGraphics can inherit Control from the host, making a left click secondary.
      event.flags = []
      event.setIntegerValueField(.mouseEventClickState, value: Int64(clicks ?? 0))
      return [event]
    case "key", "text":
      return [true, false].compactMap { down in
        let event = CGEvent(
          keyboardEventSource: nil, virtualKey: CGKeyCode(code ?? 0), keyDown: down)
        event?.flags = down ? CGEventFlags(rawValue: UInt64(flags ?? 0)) : []
        if let text {
          let units = Array(text.utf16)
          event?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
        }
        return event
      }
    case "scroll", "pixels":
      return [
        CGEvent(
          scrollWheelEvent2Source: nil, units: e == "pixels" ? .pixel : .line, wheelCount: 2,
          wheel1: Int32(dy ?? 0), wheel2: Int32(dx ?? 0), wheel3: 0)
      ].compactMap { $0 }
    default: return []
    }
  }
}

private func inputs(width: Int, height: Int, display: CGDirectDisplayID, bounds: CGRect) {
  var held = false
  while let line = readLine() {
    guard CGMainDisplayID() == display, CGDisplayBounds(display) == bounds, AXIsProcessTrusted(),
      let steps = try? JSONDecoder().decode([Step].self, from: Data(line.utf8))
    else { break }
    for step in steps {
      for event in step.events(in: bounds, width: width, height: height) {
        if event.type == .leftMouseDown { held = true }
        if event.type == .leftMouseUp { held = false }
        event.post(tap: .cghidEventTap)
      }
    }
  }
  if held, let at = CGEvent(source: nil)?.location {
    CGEvent(
      mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: at,
      mouseButton: .left)?.post(tap: .cghidEventTap)
  }
  exit(0)
}

private struct StillRequest: Decodable {
  let action: String
  let skip: Bool
  let region: Region?
  let expectedScreen: Size?
  let x, y: Int32?
  let submit: Bool?
  let tab: Int32?
  let sequence: SequenceStep?
  struct SequenceStep: Decodable {
    let id: String
    let index: Int32
    let next: String?
  }
  struct Size: Decodable {
    let width, height: Int32
  }
  struct Region: Decodable {
    let x, y, width, height: Int32
  }
}

private func stills(fixture: CGImage?) {
  let decoder = JSONDecoder()
  let empty = Data()
  requests: while let line = readLine() {
    guard let request = try? decoder.decode(StillRequest.self, from: Data(line.utf8)) else {
      return
    }
    let shot = request.action == "screenshot"
    let release = request.action == "release"
    let skip = request.skip || release
    let display = CGMainDisplayID()
    let bounds =
      fixture == nil ? CGDisplayBounds(display) : CGRect(x: 0, y: 0, width: 2560, height: 1440)
    let width = Int32(min(1280, bounds.width))
    guard width > 0 else { return }
    let height = Int32((bounds.height * CGFloat(width) / bounds.width).rounded())
    if let size = request.expectedScreen, size.width != width || size.height != height {
      send(empty, kind: 10)
      continue
    }
    func allowed() -> Bool {
      if fixture != nil { return true }
      return CGMainDisplayID() == display && CGDisplayBounds(display) == bounds
        && (release || CGPreflightScreenCaptureAccess()) && (shot || AXIsProcessTrusted())
    }
    guard allowed() else {
      send(empty, kind: 5)
      continue
    }
    let sequence = request.sequence
    let observe = !release && !(skip && request.action == "move")
    if release { FauveForgetTarget() }
    let target: CFTypeRef? =
      (shot || release || fixture != nil)
      ? nil
      : FauveCopyTarget(
        display, width, height, sequence?.id, sequence?.index ?? 0,
        request.x ?? -1, request.y ?? -1, request.action == "type",
        request.action == "type" || request.action == "key",
        sequence?.next == "type", sequence?.next == "key", request.tab ?? 0)
    if sequence != nil && fixture == nil && target == nil {
      send(empty, kind: 11)
      continue
    }
    let compare = !shot && observe && fixture == nil
    let baseline = compare ? FauveCopyBaseline(display, width, height, target) : nil
    if compare && baseline == nil {
      send(empty, kind: 5)
      continue
    }
    send(empty, kind: sequence == nil ? 4 : 12)
    guard let input = readLine(),
      let steps = try? decoder.decode([Step].self, from: Data(input.utf8)),
      steps.isEmpty == shot, allowed()
    else { return }
    let events = steps.map { $0.events(in: bounds, width: Int(width), height: Int(height)) }
    guard
      zip(steps, events).allSatisfy({ step, group in
        group.count == (step.e == "key" || step.e == "text" ? 2 : 1)
      })
    else {
      send(empty, kind: 6)
      continue
    }
    if let target, !FauveTargetReady(target) {
      send(empty, kind: 11)
      continue
    }
    for (i, pair) in zip(steps, events).enumerated() {
      let (step, group) = pair
      if i > 0, request.action == "type", sequence != nil, let target,
        !allowed() || !FauveTargetReady(target)
      {
        send(empty, kind: 13)
        continue requests
      }
      if fixture == nil { for event in group { event.post(tap: .cghidEventTap) } }
      if !release && i + 1 < steps.count && step.e != "scroll" {
        Thread.sleep(forTimeInterval: step.e == "text" ? 0.020 : 0.030)
      }
    }
    if !observe {
      guard allowed() else { return }
      if let target, skip && !FauveContinue(target) {
        send(empty, kind: 13)
      } else {
        send(empty, kind: 7)
      }
      continue
    }
    let region = request.region
    let x = region?.x ?? 0
    let y = region?.y ?? 0
    let w = region?.width ?? 0
    let h = region?.height ?? 0
    let wait: Int32
    switch request.action {
    case "screenshot": wait = 0
    case "type": wait = 20
    case "move": wait = 25
    case "key": wait = 40
    case "click": wait = 45
    default: wait = 75
    }
    let png: CFData?
    if let fixture {
      png = FauveCopyFixture(fixture, wait, request.submit == true, skip, x, y, w, h)
    } else {
      png = FauveCopyScreenshot(
        display, width, height, baseline, target, wait, request.submit == true, skip, x, y, w, h)
    }
    if let target, skip && png != nil && !FauveContinue(target) {
      send(empty, kind: 13)
      continue
    }
    if let png, allowed() { send(png as Data, kind: skip ? 7 : 8) } else { send(empty, kind: 9) }
  }
}

@main
struct LiveDesktop {
  static func main() async throws {
    if CommandLine.arguments.dropFirst().first == "--computer" {
      if #available(macOS 14, *) {
        await Task.detached { stills(fixture: nil) }.value
      }
      return
    }
    if CommandLine.arguments.dropFirst().first == "--computer-fixture" {
      guard CommandLine.arguments.count == 3 else { exit(6) }
      let url = URL(fileURLWithPath: CommandLine.arguments[2])
      guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
        let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
        image.width == 2560, image.height == 1440
      else { exit(6) }
      stills(fixture: image)
      return
    }
    let jpeg = CommandLine.arguments.contains("--jpeg")
    if CommandLine.arguments.contains("--test") {
      guard !FauveFrameReady(false, true, 399, 40), !FauveFrameReady(true, false, 100, 65),
        !FauveFrameReady(true, true, 64, 65), FauveFrameReady(true, true, 65, 65),
        FauveFrameReady(false, false, 400, 65)
      else { exit(6) }
      // Exercise the real encoder without reading the display or posting input.
      let steps = try JSONDecoder().decode(
        [Step].self,
        from: Data(
          """
          [{"e":"mouse","type":1,"button":0,"clicks":1},
           {"e":"mouse","type":6,"x":320,"y":180,"button":0,"clicks":1},
           {"e":"mouse","type":2,"button":0,"clicks":1},
           {"e":"mouse","type":3,"button":1,"clicks":1},
           {"e":"mouse","type":4,"button":1,"clicks":1},
           {"e":"text","text":"Hi"},{"e":"pixels","dx":3,"dy":5},
           {"e":"key","code":48,"flags":131072}]
          """.utf8))
      let events = steps.flatMap {
        $0.events(in: CGRect(x: 0, y: 0, width: 1280, height: 720), width: 640, height: 360)
      }
      let mouse = events.prefix(5)
      guard
        events.map(\.type) == [
          .leftMouseDown, .leftMouseDragged, .leftMouseUp, .rightMouseDown, .rightMouseUp,
          .keyDown, .keyUp, .scrollWheel, .keyDown, .keyUp,
        ], mouse.allSatisfy({ $0.flags.isEmpty }),
        events[8].flags == .maskShift, events[9].flags.isEmpty,
        mouse.map({ $0.getIntegerValueField(.mouseEventButtonNumber) }) == [0, 0, 0, 1, 1],
        events[1].location == CGPoint(x: 640, y: 360)
      else { exit(6) }
      let output = Capture(width: 640, height: 360, jpeg: jpeg)
      var pixel: CVPixelBuffer?
      guard
        CVPixelBufferCreate(
          nil, 640, 360, kCVPixelFormatType_32BGRA,
          [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pixel) == noErr,
        let pixel
      else { exit(2) }
      for index in 0..<4 {
        CVPixelBufferLockBaseAddress(pixel, [])
        memset(
          CVPixelBufferGetBaseAddress(pixel), 40 * Int32(index), CVPixelBufferGetDataSize(pixel))
        CVPixelBufferUnlockBaseAddress(pixel, [])
        output.push(pixel, at: CMTime(value: Int64(index), timescale: 30))
        output.finish()
      }
      return
    }
    guard CGPreflightScreenCaptureAccess() else { exit(4) }
    guard AXIsProcessTrusted() else { exit(5) }
    let id = CGMainDisplayID()
    let bounds = CGDisplayBounds(id)
    let content = try await SCShareableContent.excludingDesktopWindows(
      false, onScreenWindowsOnly: true)
    guard let display = content.displays.first(where: { $0.displayID == id }) else { exit(3) }
    let config = SCStreamConfiguration()
    let scale = min((jpeg ? 1440 : 1920) / bounds.width, (jpeg ? 900 : 1200) / bounds.height, 2)
    config.width = Int(bounds.width * scale) / 2 * 2
    config.height = Int(bounds.height * scale) / 2 * 2
    config.queueDepth = 3
    config.showsCursor = false
    config.pixelFormat = kCVPixelFormatType_32BGRA
    let output = Capture(width: config.width, height: config.height, jpeg: jpeg)
    config.minimumFrameInterval = CMTime(value: 1, timescale: output.usesJPEG ? 15 : 30)
    let stream = SCStream(
      filter: SCContentFilter(display: display, excludingWindows: []),
      configuration: config, delegate: output)
    try stream.addStreamOutput(
      output, type: .screen, sampleHandlerQueue: DispatchQueue(label: "video"))
    try await stream.startCapture()
    let width = config.width
    let height = config.height
    await Task.detached(priority: .userInitiated) {
      inputs(width: width, height: height, display: id, bounds: bounds)
    }.value
    try await stream.stopCapture()
  }
}
