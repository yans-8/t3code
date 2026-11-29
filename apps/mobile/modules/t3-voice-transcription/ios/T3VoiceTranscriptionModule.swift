import AudioToolbox
import AVFoundation
import Speech
import ExpoModulesCore
import Foundation

public class T3VoiceTranscriptionModule: Module {
  @MainActor private var activeCapture: AnyObject?

  @available(iOS 26, *)
  @MainActor private func beginCapture(id: Int, locale: String) async throws {
    guard activeCapture == nil else { throw CocoaError(.featureUnsupported) }
    let capture = LiveAppleSpeechCapture(id: id, locale: locale)
    activeCapture = capture
    do {
      try await capture.start { [weak self] text in
        self?.sendEvent("appleSpeechPartial", ["id": id, "text": text])
      }
    } catch {
      await capture.cancel()
      if activeCapture === capture { activeCapture = nil }
      throw error
    }
  }

  @available(iOS 26, *)
  @MainActor private func finishCapture(id: Int) async throws -> String {
    guard let capture = activeCapture as? LiveAppleSpeechCapture, capture.id == id else { return "" }
    defer { if activeCapture === capture { activeCapture = nil } }
    return try await capture.finish()
  }

  @available(iOS 26, *)
  @MainActor private func cancelCapture(id: Int) async {
    guard let capture = activeCapture as? LiveAppleSpeechCapture, capture.id == id else { return }
    await capture.cancel()
    if activeCapture === capture { activeCapture = nil }
  }

  public func definition() -> ModuleDefinition {
    Name("T3VoiceTranscription")
    Events("appleSpeechPartial")

    AsyncFunction("startAppleLiveSpeech") { (id: Int, locale: String) async throws in
      guard #available(iOS 26, *) else { throw CocoaError(.featureUnsupported) }
      try await self.beginCapture(id: id, locale: locale)
    }
    AsyncFunction("finishAppleLiveSpeech") { (id: Int) async throws -> String in
      guard #available(iOS 26, *) else { throw CocoaError(.featureUnsupported) }
      return try await self.finishCapture(id: id)
    }
    AsyncFunction("cancelAppleLiveSpeech") { (id: Int) async in
      if #available(iOS 26, *) { await self.cancelCapture(id: id) }
    }

    Function("isAppleSpeechAvailable") {
      if #available(iOS 26, *) { return AppleSpeechEngine.isAvailable }
      return false
    }

    AsyncFunction("prepareAppleSpeech") { (locale: String) async throws -> String? in
      guard #available(iOS 26, *) else { throw CocoaError(.featureUnsupported) }
      do {
        return try await AppleSpeechEngine.prepare(locale)
      } catch AppleSpeechEngine.Failure.unsupportedLocale {
        return nil
      }
    }

    AsyncFunction("transcribeWithAppleSpeech") { (uri: URL, locale: String) async throws -> String in
      guard #available(iOS 26, *) else { throw CocoaError(.featureUnsupported) }
      return try await AppleSpeechEngine.transcribe(locale, file: uri)
    }

    AsyncFunction("decodeRecording") { (uri: URL) throws -> Data in
      guard uri.isFileURL else { throw CocoaError(.fileReadUnsupportedScheme) }
      var opened: ExtAudioFileRef?
      try check(ExtAudioFileOpenURL(uri as CFURL, &opened))
      guard let file = opened else { throw CocoaError(.fileReadCorruptFile) }
      defer { ExtAudioFileDispose(file) }
      var format = AudioStreamBasicDescription(
        mSampleRate: 16_000, mFormatID: kAudioFormatLinearPCM,
        mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked,
        mBytesPerPacket: 2, mFramesPerPacket: 1, mBytesPerFrame: 2,
        mChannelsPerFrame: 1, mBitsPerChannel: 16, mReserved: 0)
      let formatSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
      try check(ExtAudioFileSetProperty(file, kExtAudioFileProperty_ClientDataFormat, formatSize, &format))
      var pcm = Data()
      var chunk = [Int16](repeating: 0, count: 8192)
      try chunk.withUnsafeMutableBytes { bytes in
        while true {
          var frames = UInt32(bytes.count / 2)
          var buffers = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(
            mNumberChannels: 1, mDataByteSize: UInt32(bytes.count), mData: bytes.baseAddress))
          try check(ExtAudioFileRead(file, &frames, &buffers))
          if frames == 0 { break }
          let count = Int(frames) * 2
          guard pcm.count + count <= 16_000 * 2 * 301 else { throw CocoaError(.fileReadTooLarge) }
          pcm.append(contentsOf: bytes.prefix(count))
        }
      }
      guard !pcm.isEmpty else { throw CocoaError(.fileReadCorruptFile) }
      return pcm
    }
  }
}

private func check(_ status: OSStatus) throws {
  guard status == noErr else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
}


@available(iOS 26, *)
@MainActor
private final class LiveAppleSpeechCapture {
  let id: Int
  private let transcriber: SpeechTranscriber
  private let analyzer: SpeechAnalyzer
  private let engine = AVAudioEngine()
  private var input: AsyncStream<AnalyzerInput>.Continuation?
  private var analysis: Task<Void, Error>?
  private var results: Task<String, Error>?
  private var cancelled = false

  init(id: Int, locale: String) {
    self.id = id
    transcriber = SpeechTranscriber(locale: Locale(identifier: locale), preset: .progressiveTranscription)
    analyzer = SpeechAnalyzer(modules: [transcriber])
  }

  func start(onText: @escaping (String) -> Void) async throws {
    let node = engine.inputNode
    let source = node.outputFormat(forBus: 0)
    guard source.sampleRate > 0, source.channelCount > 0,
      let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber], considering: source),
      let converter = AVAudioConverter(from: source, to: format)
    else { throw CocoaError(.featureUnsupported) }
    guard !cancelled else { throw CancellationError() }

    let (stream, continuation) = AsyncStream<AnalyzerInput>.makeStream()
    input = continuation
    results = Task { [transcriber] in
      var final: [String] = []
      for try await result in transcriber.results {
        let text = String(result.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { continue }
        if result.isFinal { final.append(text) }
        onText((result.isFinal ? final : final + [text]).joined(separator: " "))
      }
      return final.joined(separator: " ")
    }
    analysis = Task { [analyzer] in
      // The audio tap can buffer speech while the analyzer warms up.
      try await analyzer.prepareToAnalyze(in: format)
      try Task.checkCancellation()
      if let lastSample = try await analyzer.analyzeSequence(stream) {
        try await analyzer.finalizeAndFinish(through: lastSample)
      } else {
        await analyzer.cancelAndFinishNow()
      }
    }
    node.installTap(onBus: 0, bufferSize: 1024, format: source) { buffer, _ in
      let capacity = AVAudioFrameCount(ceil(Double(buffer.frameLength) * format.sampleRate / source.sampleRate)) + 16
      guard let converted = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return }
      var consumed = false
      let status = converter.convert(to: converted, error: nil) { _, inputStatus in
        inputStatus.pointee = consumed ? .noDataNow : .haveData
        if consumed { return nil }
        consumed = true
        return buffer
      }
      if status != .error && converted.frameLength > 0 {
        continuation.yield(AnalyzerInput(buffer: converted))
      }
    }
    try engine.start()
  }

  func finish() async throws -> String {
    stopAudio()
    do {
      try await analysis?.value
      return try await results?.value ?? ""
    } catch {
      await cancel()
      throw error
    }
  }

  func cancel() async {
    cancelled = true
    stopAudio()
    analysis?.cancel()
    results?.cancel()
    await analyzer.cancelAndFinishNow()
  }

  private func stopAudio() {
    guard let input else { return }
    engine.stop()
    engine.inputNode.removeTap(onBus: 0)
    input.finish()
    self.input = nil
  }
}
