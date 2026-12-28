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
        event?.flags = CGEventFlags(rawValue: UInt64(flags ?? 0))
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

@main
struct LiveDesktop {
  static func main() async throws {
    let jpeg = CommandLine.arguments.contains("--jpeg")
    if CommandLine.arguments.contains("--test") {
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
           {"e":"text","text":"Hi"},{"e":"pixels","dx":3,"dy":5}]
          """.utf8))
      let events = steps.flatMap {
        $0.events(in: CGRect(x: 0, y: 0, width: 1280, height: 720), width: 640, height: 360)
      }
      let mouse = events.prefix(5)
      guard events.map(\.type) == [
        .leftMouseDown, .leftMouseDragged, .leftMouseUp, .rightMouseDown, .rightMouseUp,
        .keyDown, .keyUp, .scrollWheel,
      ], mouse.allSatisfy({ $0.flags.isEmpty }),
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
