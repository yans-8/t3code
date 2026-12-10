import AudioToolbox
import AVFoundation
import ExpoModulesCore
import Foundation
import os
import Speech
import UIKit

public class T3VoiceTranscriptionModule: Module {
  @MainActor private var activeCapture: AnyObject?
  @MainActor private var preparedSpeech: AnyObject?
  @MainActor private var lastPreparedLocale: String?
  @MainActor private var warmQueue: AnyObject?
  @MainActor private var warmIdleTimer: Task<Void, Never>?
  @MainActor private var warmEnabled = false
  @MainActor private var captureHapticsBefore: Bool?
  @MainActor private var warmObservers: [NSObjectProtocol] = []
  @MainActor private var warmGeneration = 0
  @MainActor private var pendingWarmTask: Task<Bool, Never>?
  private let warmReady = OSAllocatedUnfairLock<Bool>(initialState: false)
  private let liveLevel = T3VoiceTranscriptionModule.sharedLiveLevel
  private static let captionCaptureId = -1
  private static let warmIdleTimeoutSeconds = 180
  private static let sharedLiveLevel = OSAllocatedUnfairLock<Double?>(initialState: nil)

  // Ask T3 opens the built-in microphone from its App Intent, before React Native is ready.
  // The next built-in-mic dictation adopts it; unadopted audio is dropped after 15 seconds.
  private static let askT3CaptureId = -3
  private static let askT3Ready = OSAllocatedUnfairLock<Bool>(initialState: false)
  @MainActor private static var askT3Capture: AnyObject?
  @MainActor private static var askT3Expiry: Task<Void, Never>?
  @MainActor private static var askT3ErrorSink: (@MainActor (String, String) -> Void)?

  @MainActor public static func beginAskT3Capture() {
    guard #available(iOS 26, *) else { return }
    guard askT3Capture == nil, AVAudioApplication.shared.recordPermission == .granted else { return }
    let session = AVAudioSession.sharedInstance()
    let capture = LiveAppleSpeechCapture(
      id: askT3CaptureId,
      allowBluetoothRecording: false,
      preferredInputUid: nil,
      liveLevel: sharedLiveLevel,
      deactivatesAudio: false
    )
    do {
      try session.setCategory(
        .playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothA2DP])
      if let builtIn = session.availableInputs?.first(where: { $0.portType == .builtInMic }) {
        try? session.setPreferredInput(builtIn)
      }
      try session.setActive(true)
      askT3ErrorSink = nil
      try capture.startAudio(onError: { code, message in
        T3VoiceTranscriptionModule.askT3ErrorSink?(code, message)
      })
    } catch {
      capture.discardAudio()
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
      return
    }
    askT3Capture = capture
    askT3Ready.withLock { $0 = true }
    askT3Expiry = Task { @MainActor in
      try? await Task.sleep(for: .seconds(15))
      guard !Task.isCancelled else { return }
      dropAskT3Capture(deactivate: true)
    }
  }

  @MainActor private static func dropAskT3Capture(deactivate: Bool) {
    askT3Expiry?.cancel()
    askT3Expiry = nil
    askT3ErrorSink = nil
    askT3Ready.withLock { $0 = false }
    guard #available(iOS 26, *), let capture = askT3Capture as? LiveAppleSpeechCapture else { return }
    askT3Capture = nil
    capture.discardAudio()
    sharedLiveLevel.withLock { $0 = nil }
    if deactivate {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
  }

  // A built-in-mic dictation takes over the Ask T3 capture with its buffered audio.
  @available(iOS 26, *)
  @MainActor private func adoptAskT3Capture(
    id: Int,
    allowBluetoothRecording: Bool,
    onError: @escaping @MainActor (String, String) -> Void
  ) -> LiveAppleSpeechCapture? {
    guard id != Self.captionCaptureId, activeCapture == nil,
      let early = Self.askT3Capture as? LiveAppleSpeechCapture else { return nil }
    guard !allowBluetoothRecording else {
      Self.dropAskT3Capture(deactivate: false)
      return nil
    }
    Self.askT3Capture = nil
    Self.askT3Ready.withLock { $0 = false }
    Self.askT3Expiry?.cancel()
    Self.askT3Expiry = nil
    Self.askT3ErrorSink = onError
    dropWarmQueue(notify: false)
    early.adopt(id: id)
    activeCapture = early
    enableCaptureHaptics()
    return early
  }

  @available(iOS 26, *)
  @MainActor private func prewarmSpeech(locale: String) {
    lastPreparedLocale = locale
    let previous = preparedSpeech as? LiveAppleSpeechAnalyzer
    guard previous?.locale != locale else { return }
    previous?.preparation?.cancel()
    preparedSpeech = LiveAppleSpeechAnalyzer(locale: locale, prewarm: true)
  }

  @available(iOS 26, *)
  @MainActor private func clearWarmObservers() {
    for observer in warmObservers { NotificationCenter.default.removeObserver(observer) }
    warmObservers.removeAll()
  }

  @MainActor private func enableCaptureHaptics() {
    guard captureHapticsBefore == nil else { return }
    let session = AVAudioSession.sharedInstance()
    let before = session.allowHapticsAndSystemSoundsDuringRecording
    do {
      // Change this only after capture has opened; never slow cold microphone startup.
      try session.setAllowHapticsAndSystemSoundsDuringRecording(true)
      captureHapticsBefore = before
    } catch {}
  }

  @MainActor private func restoreCaptureHaptics() {
    guard let before = captureHapticsBefore else { return }
    captureHapticsBefore = nil
    try? AVAudioSession.sharedInstance().setAllowHapticsAndSystemSoundsDuringRecording(before)
  }

  @available(iOS 26, *)
  @MainActor private func dropWarmQueue(notify: Bool = true, nativeTakeover: Bool = false) {
    warmGeneration += 1
    warmIdleTimer?.cancel()
    warmIdleTimer = nil
    clearWarmObservers()
    let queue = warmQueue as? LivePCMInputQueue
    warmQueue = nil
    warmReady.withLock { $0 = false }
    queue?.stop()
    if queue != nil { restoreCaptureHaptics() }
    if notify && (queue != nil || (nativeTakeover && pendingWarmTask != nil)) {
      sendEvent("warmBluetoothLost", ["nativeTakeover": nativeTakeover])
    }
  }

  @available(iOS 26, *)
  @MainActor private func retainWarmQueue(_ queue: LivePCMInputQueue) -> Bool {
    let session = AVAudioSession.sharedInstance()
    guard warmEnabled, UIApplication.shared.applicationState == .active,
      let input = session.currentRoute.inputs.first, input.portType == .bluetoothHFP else { return false }
    dropWarmQueue(notify: false)
    enableCaptureHaptics()
    warmQueue = queue
    warmReady.withLock { $0 = true }
    warmIdleTimer = Task { @MainActor [weak self] in
      try? await Task.sleep(for: .seconds(Self.warmIdleTimeoutSeconds))
      guard !Task.isCancelled else { return }
      self?.dropWarmQueue(notify: true)
    }
    let inputUID = input.uid
    let center = NotificationCenter.default
    warmObservers = [
      center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.dropWarmQueue() }
      },
      center.addObserver(forName: AVAudioSession.routeChangeNotification, object: session, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated {
          if AVAudioSession.sharedInstance().currentRoute.inputs.first?.uid != inputUID { self?.dropWarmQueue() }
        }
      },
      center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.dropWarmQueue() }
      },
      center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: session, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.dropWarmQueue() }
      },
    ]
    return true
  }

  @available(iOS 26, *)
  @MainActor private func stopWarmAudio(notify: Bool = false, nativeTakeover: Bool = false) async {
    dropWarmQueue(notify: notify, nativeTakeover: nativeTakeover)
    // Explicit playback or navigation waits for an in-flight hardware open to unwind.
    _ = await pendingWarmTask?.value
  }

  @available(iOS 26, *)
  @MainActor private func prewarmBluetoothAudio(preferredInputUid: String?) async -> Bool {
    if warmQueue != nil { return true }
    if let pendingWarmTask { return await pendingWarmTask.value }
    guard warmEnabled, activeCapture == nil, UIApplication.shared.applicationState == .active,
      AVAudioApplication.shared.recordPermission == .granted else { return false }
    let generation = warmGeneration
    let task = Task { @MainActor [weak self] () -> Bool in
      guard let self else { return false }
      let observer = NotificationCenter.default.addObserver(
        forName: UIApplication.willResignActiveNotification, object: nil, queue: .main
      ) { [weak self] _ in
        MainActor.assumeIsolated { self?.warmGeneration += 1 }
      }
      defer { NotificationCenter.default.removeObserver(observer) }
      do {
        // Both AVAudioSession routing and AudioQueue hardware activation can block for
        // hundreds of milliseconds; run them off @MainActor so the UI never hitches.
        guard let queue = try await Task.detached(priority: .userInitiated) { () throws -> LivePCMInputQueue? in
          guard let queue = try LiveAppleSpeechCapture.makeIdleBluetoothQueue(
            preferredInputUid: preferredInputUid
          ) else { return nil }
          do {
            try queue.prepare()
            try queue.start()
            return queue
          } catch {
            queue.stop()
            throw error
          }
        }.value else { return false }
        guard self.warmGeneration == generation, self.warmEnabled,
          self.activeCapture == nil, UIApplication.shared.applicationState == .active,
          self.retainWarmQueue(queue) else {
          queue.stop()
          return false
        }
        return true
      } catch { return false }
    }
    pendingWarmTask = task
    let result = await task.value
    pendingWarmTask = nil
    return result
  }

  @available(iOS 26, *)
  @MainActor private func takeWarmQueue() -> LivePCMInputQueue? {
    warmIdleTimer?.cancel()
    warmIdleTimer = nil
    clearWarmObservers()
    let queue = warmQueue as? LivePCMInputQueue
    warmQueue = nil
    warmReady.withLock { $0 = false }
    return queue
  }

  // Open the hardware tap before the language model is ready. The same capture is
  // later connected to SpeechAnalyzer; queued PCM is replayed in order.
  @available(iOS 26, *)
  @MainActor private func beginAudio(
    id: Int,
    allowBluetoothRecording: Bool,
    preferredInputUid: String?,
    onError: @escaping @MainActor (String, String) -> Void
  ) throws -> LiveAppleSpeechCapture {
    if let adopted = adoptAskT3Capture(
      id: id, allowBluetoothRecording: allowBluetoothRecording, onError: onError)
    {
      return adopted
    }
    guard activeCapture == nil else { throw CocoaError(.featureUnsupported) }
    let capture = LiveAppleSpeechCapture(
      id: id,
      allowBluetoothRecording: allowBluetoothRecording,
      preferredInputUid: preferredInputUid,
      liveLevel: liveLevel,
      deactivatesAudio: id == Self.captionCaptureId
    )
    activeCapture = capture
    do {
      let reusable: LivePCMInputQueue?
      if id != Self.captionCaptureId && allowBluetoothRecording && warmEnabled &&
        UIApplication.shared.applicationState == .active {
        reusable = takeWarmQueue()
      } else {
        dropWarmQueue(nativeTakeover: id == Self.captionCaptureId)
        reusable = nil
      }
      try capture.startAudio(reusing: reusable, onError: onError)
      // Allow the release and lock feedback only once the hardware is already open.
      if id != Self.captionCaptureId { enableCaptureHaptics() }
      return capture
    } catch {
      capture.discardAudio()
      restoreCaptureHaptics()
      activeCapture = nil
      liveLevel.withLock { $0 = nil }
      throw error
    }
  }

  @available(iOS 26, *)
  @MainActor private func beginCapture(
    id: Int,
    locale: String,
    allowBluetoothRecording: Bool,
    preferredInputUid: String?,
    vocabulary: [String] = [],
    requireExistingAudio: Bool = false,
    onText: @escaping @MainActor (String) -> Void,
    onError: @escaping @MainActor (String, String) -> Void
  ) async throws {
    let capture: LiveAppleSpeechCapture
    if let active = activeCapture as? LiveAppleSpeechCapture, active.id == id {
      capture = active
    } else {
      guard !requireExistingAudio else { throw CancellationError() }
      capture = try beginAudio(
        id: id,
        allowBluetoothRecording: allowBluetoothRecording,
        preferredInputUid: preferredInputUid,
        onError: onError
      )
    }
    lastPreparedLocale = locale
    let prepared = preparedSpeech as? LiveAppleSpeechAnalyzer
    let speech: LiveAppleSpeechAnalyzer
    if let prepared, prepared.locale == locale {
      preparedSpeech = nil
      speech = prepared
    } else {
      speech = LiveAppleSpeechAnalyzer(locale: locale, prewarm: false)
    }
    do {
      try await capture.attachSpeech(speech, vocabulary: vocabulary, onText: onText)
    } catch {
      await capture.cancel()
      restoreCaptureHaptics()
      if activeCapture === capture {
        activeCapture = nil
        Self.askT3ErrorSink = nil
      }
      liveLevel.withLock { $0 = nil }
      if preparedSpeech == nil, UIApplication.shared.applicationState == .active,
        let locale = lastPreparedLocale
      {
        prewarmSpeech(locale: locale)
      }
      throw error
    }
  }

  @available(iOS 26, *)
  @MainActor private func finishCapture(id: Int) async throws -> String {
    guard let capture = activeCapture as? LiveAppleSpeechCapture, capture.id == id else { return "" }
    defer {
      if warmQueue == nil { restoreCaptureHaptics() }
      if activeCapture === capture {
        activeCapture = nil
        Self.askT3ErrorSink = nil
      }
      liveLevel.withLock { $0 = nil }
      if preparedSpeech == nil, UIApplication.shared.applicationState == .active,
        let locale = lastPreparedLocale
      {
        prewarmSpeech(locale: locale)
      }
    }
    do {
      return try await capture.finish(retainQueue: id == Self.captionCaptureId ? nil : { [weak self] queue in
        self?.retainWarmQueue(queue) ?? false
      })
    } catch {
      dropWarmQueue()
      throw error
    }
  }

  @available(iOS 26, *)
  @MainActor private func cancelCapture(id: Int) async {
    guard let capture = activeCapture as? LiveAppleSpeechCapture, capture.id == id else { return }
    await capture.cancel()
    if warmQueue == nil { restoreCaptureHaptics() }
    if activeCapture === capture {
      activeCapture = nil
      Self.askT3ErrorSink = nil
    }
    liveLevel.withLock { $0 = nil }
    if preparedSpeech == nil, UIApplication.shared.applicationState == .active,
      let locale = lastPreparedLocale
    {
      prewarmSpeech(locale: locale)
    }
  }

  // The native picker shares the same active capture as the React Native composer.
  @available(iOS 26, *)
  @MainActor public var supportsCaptionDictation: Bool { AppleSpeechEngine.isAvailable }

  @available(iOS 26, *)
  @MainActor public func startCaptionDictation(
    locale: Locale,
    vocabulary: [String] = [],
    onText: @escaping @MainActor (String) -> Void,
    onError: @escaping @MainActor (String, String) -> Void
  ) async throws {
    let supported = try await AppleSpeechEngine.prepare(locale.identifier(.bcp47))
    try Task.checkCancellation()
    await stopWarmAudio(notify: true, nativeTakeover: true)
    try Task.checkCancellation()
    try await beginCapture(
      id: Self.captionCaptureId,
      locale: supported,
      allowBluetoothRecording: true,
      preferredInputUid: nil,
      vocabulary: vocabulary,
      onText: onText,
      onError: onError
    )
  }

  @available(iOS 26, *)
  @MainActor public func finishCaptionDictation() async throws -> String {
    try await finishCapture(id: Self.captionCaptureId)
  }

  @available(iOS 26, *)
  @MainActor public func cancelCaptionDictation() async {
    await cancelCapture(id: Self.captionCaptureId)
  }

  public func definition() -> ModuleDefinition {
    Name("T3VoiceTranscription")
    Events("appleSpeechPartial", "appleSpeechError", "warmBluetoothLost")

    AsyncFunction("dropAskT3Capture") { () async in
      await MainActor.run {
        Self.dropAskT3Capture(deactivate: self.activeCapture == nil && self.warmQueue == nil)
      }
    }

    Function("hasAskT3Capture") { Self.askT3Ready.withLock { $0 } }

    Function("hasWarmBluetoothAudio") { self.warmReady.withLock { $0 } }

    Function("canPrewarmBluetoothAudio") {
      guard #available(iOS 26, *) else { return false }
      let session = AVAudioSession.sharedInstance()
      // Do not prompt for permission or interrupt outside media merely by opening a chat.
      return AVAudioApplication.shared.recordPermission == .granted && !session.isOtherAudioPlaying &&
        session.currentRoute.outputs.contains { port in
          port.portType == .bluetoothA2DP || port.portType == .bluetoothHFP || port.portType == .bluetoothLE
        }
    }

    AsyncFunction("prewarmBluetoothAudio") { (preferredInputUid: String?) async -> Bool in
      guard #available(iOS 26, *) else { return false }
      return await self.prewarmBluetoothAudio(preferredInputUid: preferredInputUid)
    }

    AsyncFunction("setWarmBluetoothEnabled") { (enabled: Bool) async in
      if #available(iOS 26, *) {
        await MainActor.run { self.warmEnabled = enabled }
        if !enabled { await self.stopWarmAudio() }
      }
    }

    AsyncFunction("stopWarmBluetoothAudio") { () async in
      if #available(iOS 26, *) { await self.stopWarmAudio() }
    }

    Function("getLiveSpeechLevel") { () -> Double? in
      self.liveLevel.withLock { $0 }
    }

    Function("getAvailableAudioInputs") { () -> [[String: String]] in
      (AVAudioSession.sharedInstance().availableInputs ?? []).map { port in
        ["uid": port.uid, "name": port.portName, "type": port.portType.rawValue]
      }
    }

    AsyncFunction("beginAppleLiveAudio") {
      (id: Int, allowBluetoothRecording: Bool?, preferredInputUid: String?) async throws in
      guard #available(iOS 26, *) else { throw CocoaError(.featureUnsupported) }
      _ = try await self.beginAudio(
        id: id,
        allowBluetoothRecording: allowBluetoothRecording ?? false,
        preferredInputUid: preferredInputUid,
        onError: { [weak self] code, message in
          self?.sendEvent("appleSpeechError", ["id": id, "code": code, "message": message])
        }
      )
    }

    AsyncFunction("startAppleLiveSpeech") {
      (id: Int, locale: String, allowBluetoothRecording: Bool?, preferredInputUid: String?,
      vocabulary: [String]?, requireExistingAudio: Bool?) async throws in
      guard #available(iOS 26, *) else { throw CocoaError(.featureUnsupported) }
      try await self.beginCapture(
        id: id,
        locale: locale,
        allowBluetoothRecording: allowBluetoothRecording ?? false,
        preferredInputUid: preferredInputUid,
        vocabulary: vocabulary ?? [],
        requireExistingAudio: requireExistingAudio ?? false,
        onText: { [weak self] text in
          self?.sendEvent("appleSpeechPartial", ["id": id, "text": text])
        },
        onError: { [weak self] code, message in
          self?.sendEvent("appleSpeechError", ["id": id, "code": code, "message": message])
        }
      )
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
        let supported = try await AppleSpeechEngine.prepare(locale)
        await self.prewarmSpeech(locale: supported)
        return supported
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

private func computeRmsDecibels(_ buffer: AVAudioPCMBuffer) -> Double {
  let frameLength = Int(buffer.frameLength)
  guard frameLength > 0 else { return -160.0 }
  var sumSquares: Double = 0
  if let floatData = buffer.floatChannelData {
    let channel = floatData[0]
    for index in 0..<frameLength {
      let sample = Double(channel[index])
      sumSquares += sample * sample
    }
  } else if let int16Data = buffer.int16ChannelData {
    let channel = int16Data[0]
    let scale = 1.0 / 32768.0
    for index in 0..<frameLength {
      let sample = Double(channel[index]) * scale
      sumSquares += sample * sample
    }
  } else {
    return -160.0
  }
  let rms = sqrt(sumSquares / Double(frameLength))
  guard rms > 1e-8 else { return -160.0 }
  return max(-160.0, min(0.0, 20.0 * log10(rms)))
}

private func copyPCMBuffer(_ source: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
  let frames = source.frameLength
  guard frames > 0, let copy = AVAudioPCMBuffer(pcmFormat: source.format, frameCapacity: frames) else {
    return nil
  }
  copy.frameLength = frames
  let channelCount = Int(source.format.channelCount)
  if let src = source.floatChannelData, let dst = copy.floatChannelData {
    let byteCount = Int(frames) * MemoryLayout<Float>.size
    if source.format.isInterleaved {
      memcpy(dst[0], src[0], byteCount * channelCount)
    } else {
      for channel in 0..<channelCount {
        memcpy(dst[channel], src[channel], byteCount)
      }
    }
    return copy
  }
  if let src = source.int16ChannelData, let dst = copy.int16ChannelData {
    let byteCount = Int(frames) * MemoryLayout<Int16>.size
    if source.format.isInterleaved {
      memcpy(dst[0], src[0], byteCount * channelCount)
    } else {
      for channel in 0..<channelCount {
        memcpy(dst[channel], src[channel], byteCount)
      }
    }
    return copy
  }
  return nil
}

private func convertPCMBuffer(
  _ buffer: AVAudioPCMBuffer,
  to format: AVAudioFormat,
  converter: AVAudioConverter?
) -> AVAudioPCMBuffer? {
  guard let converter else {
    return copyPCMBuffer(buffer)
  }
  let capacity = AVAudioFrameCount(
    ceil(Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate)
  ) + 16
  guard let converted = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else {
    return nil
  }
  var consumed = false
  var convError: NSError?
  let status = converter.convert(to: converted, error: &convError) { _, inputStatus in
    if consumed {
      inputStatus.pointee = .noDataNow
      return nil
    }
    consumed = true
    inputStatus.pointee = .haveData
    return buffer
  }
  if convError != nil || status == .error || converted.frameLength == 0 {
    converter.reset()
    return nil
  }
  return converted
}

@available(iOS 26, *)
private final class LiveAudioTapBridge: @unchecked Sendable {
  private enum State {
    case buffering([AVAudioPCMBuffer])
    case streaming(
      format: AVAudioFormat,
      converter: AVAudioConverter?,
      continuation: AsyncStream<AnalyzerInput>.Continuation
    )
    case stopped
  }

  // A cold locale may take several seconds. Keep the beginning, never evict it silently.
  private static let maxBufferedChunks = 512
  private var overflowed = false
  private let lock = NSLock()
  private let liveLevel: OSAllocatedUnfairLock<Double?>
  private var state: State = .buffering([])

  init(liveLevel: OSAllocatedUnfairLock<Double?>) {
    self.liveLevel = liveLevel
  }

  func handleTapBuffer(_ buffer: AVAudioPCMBuffer) {
    let decibels = computeRmsDecibels(buffer)
    liveLevel.withLock { $0 = decibels }

    lock.lock()
    switch state {
    case .buffering(var queued):
      if let copy = copyPCMBuffer(buffer) {
        if queued.count >= Self.maxBufferedChunks {
          overflowed = true
        } else {
          queued.append(copy)
          state = .buffering(queued)
        }
      }
      lock.unlock()
    case .streaming(let format, let converter, let continuation):
      let converted = convertPCMBuffer(buffer, to: format, converter: converter)
      lock.unlock()
      if let converted {
        continuation.yield(AnalyzerInput(buffer: converted))
      }
    case .stopped:
      lock.unlock()
    }
  }

  func attachStream(
    format: AVAudioFormat,
    converter: AVAudioConverter?,
    continuation: AsyncStream<AnalyzerInput>.Continuation
  ) -> Bool {
    // Yield queued pre-roll buffers under the lock so live tap buffers cannot overtake them.
    lock.lock()
    guard case .buffering(let queued) = state, !overflowed else {
      lock.unlock()
      continuation.finish()
      return false
    }
    for raw in queued {
      if let converted = convertPCMBuffer(raw, to: format, converter: converter) {
        continuation.yield(AnalyzerInput(buffer: converted))
      }
    }
    state = .streaming(format: format, converter: converter, continuation: continuation)
    lock.unlock()
    return true
  }

  func stop() {
    lock.lock()
    let previous = state
    state = .stopped
    lock.unlock()

    liveLevel.withLock { $0 = nil }
    if case .streaming(_, _, let continuation) = previous {
      continuation.finish()
    }
  }
}

@available(iOS 26, *)
@MainActor
private final class LiveAppleSpeechAnalyzer {
  // Long custom vocabulary lists dilute Apple's DictationTranscriber and discard the prewarmed
  // fastResults SpeechTranscriber; host cleanup already handles full vocabulary normalization.
  private static let maxVocabularyTerms = 30
  let locale: String
  let transcriber: any SpeechModule
  let analyzer: SpeechAnalyzer
  private(set) var preparation: Task<AVAudioFormat?, Never>?
  let collect: (@escaping @MainActor (String) -> Void) async throws -> String

  convenience init(locale: String, prewarm: Bool) {
    let transcriber = AppleSpeechEngine.makeTranscriber(
      for: Locale(identifier: locale),
      reportingOptions: [.volatileResults, .fastResults]
    )
    self.init(locale: locale, transcriber: transcriber, prewarm: prewarm, text: { $0.text })
  }

  private init<Transcriber: SpeechModule>(
    locale: String,
    transcriber: Transcriber,
    prewarm: Bool,
    text: @escaping (Transcriber.Result) -> AttributedString
  ) {
    self.locale = locale
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    self.transcriber = transcriber
    self.analyzer = analyzer
    collect = { onText in
      var final: [String] = []
      var lastVolatile = ""
      for try await result in transcriber.results {
        let segment = String(text(result).characters).trimmingCharacters(in: .whitespacesAndNewlines)
        if segment.isEmpty { continue }
        if result.isFinal {
          final.append(segment)
          lastVolatile = ""
        } else {
          lastVolatile = segment
        }
        onText(AppleSpeechEngine.joinTranscriptSegments(result.isFinal ? final : final + [segment]))
      }
      return final.isEmpty ? lastVolatile : AppleSpeechEngine.joinTranscriptSegments(final)
    }
    if prewarm {
      startPrewarm()
    }
  }

  func startPrewarm() {
    guard preparation == nil else { return }
    let transcriber = self.transcriber
    let analyzer = self.analyzer
    preparation = Task {
      guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(
        compatibleWith: [transcriber]
      ), !Task.isCancelled else { return nil }
      do {
        try await analyzer.prepareToAnalyze(in: format)
        return format
      } catch {
        return nil
      }
    }
  }

  @MainActor private static var vocabularyModelDownload: Task<Void, Never>?

  static func withVocabulary(locale: String, terms: [String]) async -> LiveAppleSpeechAnalyzer? {
    let phrases = Array(terms.lazy.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty })
    guard !phrases.isEmpty, phrases.count <= Self.maxVocabularyTerms,
      let supported = await DictationTranscriber.supportedLocale(equivalentTo: Locale(identifier: locale))
    else { return nil }
    let transcriber = DictationTranscriber(locale: supported, preset: .progressiveLongDictation)
    switch await AssetInventory.status(forModules: [transcriber]) {
    case .installed:
      let speech = LiveAppleSpeechAnalyzer(
        locale: locale, transcriber: transcriber, prewarm: false, text: { $0.text }
      )
      let context = AnalysisContext()
      context.contextualStrings = [.general: phrases]
      do {
        try await speech.analyzer.setContext(context)
        speech.startPrewarm()
        return speech
      } catch {
        return nil
      }
    case .supported:
      if vocabularyModelDownload == nil {
        vocabularyModelDownload = Task {
          defer { vocabularyModelDownload = nil }
          if let request = try? await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
            try? await request.downloadAndInstall()
          }
        }
      }
      return nil
    default:
      return nil
    }
  }
}

// AudioQueue opens the recording device directly instead of starting an AVAudioEngine
// graph. Feed the identical PCM buffering/analyzer path so the composer keeps live text.
@available(iOS 26, *)
private final class LivePCMInputQueue: @unchecked Sendable {
  let format: AVAudioFormat
  private struct Target {
    let bridge: LiveAudioTapBridge
    let sampleFloor: Double?
    let hostFloor: UInt64?
  }
  private let target = OSAllocatedUnfairLock<Target?>(initialState: nil)
  private let active = OSAllocatedUnfairLock<Bool>(initialState: false)
  private let callbacks = DispatchQueue(label: "com.t3.voice.pcm-input", qos: .userInitiated)
  private var queue: AudioQueueRef?

  init(sampleRate: Double, bridge: LiveAudioTapBridge?) throws {
    guard sampleRate > 0,
      let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: sampleRate,
        channels: 1, interleaved: true)
    else { throw CocoaError(.featureUnsupported) }
    self.format = format
    if let bridge { target.withLock { $0 = Target(bridge: bridge, sampleFloor: nil, hostFloor: nil) } }
  }

  // A new utterance may only contain samples captured after this attach boundary.
  // We timestamp the running queue; a buffer that straddles the boundary is trimmed.
  func attachWarm(_ bridge: LiveAudioTapBridge) -> Bool {
    guard let queue, active.withLock({ $0 }) else { return false }
    var timestamp = AudioTimeStamp()
    guard AudioQueueGetCurrentTime(queue, nil, &timestamp, nil) == noErr else { return false }
    let sampleFloor = timestamp.mFlags.contains(.sampleTimeValid) ? timestamp.mSampleTime : nil
    let hostFloor = timestamp.mFlags.contains(.hostTimeValid) ? timestamp.mHostTime : nil
    guard sampleFloor != nil || hostFloor != nil else { return false }
    target.withLock { $0 = Target(bridge: bridge, sampleFloor: sampleFloor, hostFloor: hostFloor) }
    return true
  }

  func detach() {
    target.withLock { $0 = nil }
    // Drain an in-flight callback before finishing its analyzer.
    callbacks.sync {}
  }

  func prepare() throws {
    var streamFormat = format.streamDescription.pointee
    var created: AudioQueueRef?
    try check(AudioQueueNewInputWithDispatchQueue(&created, &streamFormat, 0, callbacks) {
      [weak self] queue, buffer, timestamp, _, _ in
      self?.receive(queue, buffer, timestamp.pointee)
    })
    guard let created else { throw CocoaError(.featureUnsupported) }
    queue = created
    // 40 ms keeps the first captured sample visible quickly and avoids tiny allocations.
    let capacity = UInt32(format.sampleRate * 0.04) * streamFormat.mBytesPerFrame
    for _ in 0..<3 {
      var buffer: AudioQueueBufferRef?
      try check(AudioQueueAllocateBuffer(created, capacity, &buffer))
      guard let buffer else { throw CocoaError(.featureUnsupported) }
      try check(AudioQueueEnqueueBuffer(created, buffer, 0, nil))
    }
  }

  func start() throws {
    guard let queue else { throw CocoaError(.featureUnsupported) }
    active.withLock { $0 = true }
    try check(AudioQueueStart(queue, nil))
  }

  private func receive(_ queue: AudioQueueRef, _ buffer: AudioQueueBufferRef, _ timestamp: AudioTimeStamp) {
    guard active.withLock({ $0 }) else { return }
    // With no attached target, do not even allocate or read PCM: the buffer is recycled.
    if let target = target.withLock({ $0 }) {
      let bytesPerFrame = Int(format.streamDescription.pointee.mBytesPerFrame)
      let frameCount = Int(buffer.pointee.mAudioDataByteSize) / bytesPerFrame
      var skip = 0
      if let floor = target.sampleFloor, timestamp.mFlags.contains(.sampleTimeValid) {
        skip = Int(min(Double(frameCount), max(0, ceil(floor - timestamp.mSampleTime))))
      } else if let floor = target.hostFloor, timestamp.mFlags.contains(.hostTimeValid) {
        if timestamp.mHostTime < floor {
          let seconds = AVAudioTime.seconds(forHostTime: floor - timestamp.mHostTime)
          skip = Int(min(Double(frameCount), max(0, ceil(seconds * format.sampleRate))))
        }
      } else if target.sampleFloor != nil || target.hostFloor != nil {
        // No comparable timestamp: drop the buffer rather than pass pre-press audio.
        skip = frameCount
      }
      let frames = AVAudioFrameCount(frameCount - skip)
      if frames > 0,
        let pcm = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames),
        let destination = pcm.int16ChannelData?[0]
      {
        pcm.frameLength = frames
        memcpy(destination, buffer.pointee.mAudioData.advanced(by: skip * bytesPerFrame),
          Int(frames) * bytesPerFrame)
        target.bridge.handleTapBuffer(pcm)
      }
    }
    if active.withLock({ $0 }) {
      _ = AudioQueueEnqueueBuffer(queue, buffer, 0, nil)
    }
  }

  // Dispose synchronously before releasing the bridge; callbacks cannot outlive this capture.
  func stop() {
    active.withLock { $0 = false }
    target.withLock { $0 = nil }
    guard let queue else { return }
    self.queue = nil
    AudioQueueStop(queue, true)
    AudioQueueDispose(queue, true)
  }
}

@available(iOS 26, *)
@MainActor
private final class LiveAppleSpeechCapture {
  private(set) var id: Int
  private let allowBluetoothRecording: Bool
  private let preferredInputUid: String?
  private let liveLevel: OSAllocatedUnfairLock<Double?>
  private var speech: LiveAppleSpeechAnalyzer?
  private var sourceFormat: AVAudioFormat?
  private var engine: AVAudioEngine?
  private var pcmQueue: LivePCMInputQueue?
  private let deactivatesAudio: Bool
  private var tapBridge: LiveAudioTapBridge?
  private var tapInstalled = false
  private var audioStopped = false
  private let startupAt = ProcessInfo.processInfo.systemUptime
  private var startupTiming: [String: Double] = [:]
  private var observers: [NSObjectProtocol] = []
  private var analysis: Task<Void, Error>?
  private var results: Task<String, Error>?
  private var cancelled = false

  init(
    id: Int,
    allowBluetoothRecording: Bool,
    preferredInputUid: String?,
    liveLevel: OSAllocatedUnfairLock<Double?>,
    deactivatesAudio: Bool
  ) {
    self.id = id
    self.deactivatesAudio = deactivatesAudio
    self.allowBluetoothRecording = allowBluetoothRecording
    self.preferredInputUid = preferredInputUid
    self.liveLevel = liveLevel
  }

  func adopt(id: Int) {
    self.id = id
    markStartup("askT3Adopted")
    writeStartupTiming()
  }

  private func markStartup(_ stage: String) {
    startupTiming[stage] = (ProcessInfo.processInfo.systemUptime - startupAt) * 1000
  }

  private func writeStartupTiming() {
    guard !deactivatesAudio,
      let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first,
      let data = try? JSONSerialization.data(withJSONObject: startupTiming)
    else { return }
    try? data.write(to: cache.appendingPathComponent("t3-native-audio-startup-timing.json"), options: .atomic)
  }

  private func configureAudioSession() throws {
    let session = AVAudioSession.sharedInstance()
    var options: AVAudioSession.CategoryOptions = [.defaultToSpeaker]
    let mode: AVAudioSession.Mode
    if allowBluetoothRecording {
      options.insert(.allowBluetoothHFP)
      options.insert(.bluetoothHighQualityRecording)
      mode = .default
    } else {
      options.insert(.allowBluetoothA2DP)
      // The Expo composer already activated playAndRecord in its default mode.
      // Switching an active hardware route to measurement just before engine.start
      // creates a second route transition. Preserve the caption-specific mode.
      mode = deactivatesAudio ? .measurement : .default
    }
    if session.category != .playAndRecord || session.mode != mode || session.categoryOptions != options {
      try session.setCategory(.playAndRecord, mode: mode, options: options)
    }
    markStartup("category")
    if let uid = preferredInputUid,
      let preferred = session.availableInputs?.first(where: { $0.uid == uid })
    {
      if session.preferredInput?.uid != preferred.uid && session.currentRoute.inputs.first?.uid != preferred.uid {
        try? session.setPreferredInput(preferred)
      }
    } else if !allowBluetoothRecording,
      let builtIn = session.availableInputs?.first(where: { $0.portType == .builtInMic })
    {
      if session.preferredInput?.uid != builtIn.uid && session.currentRoute.inputs.first?.uid != builtIn.uid {
        try? session.setPreferredInput(builtIn)
      }
    } else {
      if session.preferredInput != nil { try? session.setPreferredInput(nil) }
    }
    markStartup("input")
    // The React Native voice controller owns and has already activated its session.
    // Only caption dictation owns native session activation.
    if deactivatesAudio { try session.setActive(true) }
    markStartup("activated")
    startupTiming["inputIsBuiltIn"] = session.currentRoute.inputs.first?.portType == .builtInMic ? 1 : 0
    startupTiming["inputIsBluetooth"] = session.currentRoute.inputs.first?.portType == .bluetoothHFP ? 1 : 0
    startupTiming["sampleRate"] = session.sampleRate
    startupTiming["ioBufferMs"] = session.ioBufferDuration * 1000
  }

  nonisolated static func makeIdleBluetoothQueue(preferredInputUid: String?) throws -> LivePCMInputQueue? {
    let session = AVAudioSession.sharedInstance()
    let options: AVAudioSession.CategoryOptions = [
      .defaultToSpeaker, .allowBluetoothHFP, .bluetoothHighQualityRecording,
    ]
    if session.category != .playAndRecord || session.mode != .default || session.categoryOptions != options {
      try session.setCategory(.playAndRecord, mode: .default, options: options)
    }
    if let uid = preferredInputUid,
      let preferred = session.availableInputs?.first(where: { $0.uid == uid })
    {
      if session.preferredInput?.uid != preferred.uid && session.currentRoute.inputs.first?.uid != preferred.uid {
        try? session.setPreferredInput(preferred)
      }
    } else if session.preferredInput != nil {
      try? session.setPreferredInput(nil)
    }
    guard session.currentRoute.inputs.first?.portType == .bluetoothHFP else { return nil }
    return try LivePCMInputQueue(sampleRate: session.sampleRate, bridge: nil)
  }

  private func recordActiveRoute() {
    let session = AVAudioSession.sharedInstance()
    let route = session.currentRoute.inputs.first
    startupTiming["activeBluetoothHighQualitySupported"] = route?.bluetoothMicrophoneExtension?.highQualityRecording.isSupported == true ? 1 : 0
    startupTiming["activeBluetoothHighQualityEnabled"] = route?.bluetoothMicrophoneExtension?.highQualityRecording.isEnabled == true ? 1 : 0
    startupTiming["hapticsDuringRecording"] = session.allowHapticsAndSystemSoundsDuringRecording ? 1 : 0
    startupTiming["inputIsBluetooth"] = route?.portType == .bluetoothHFP ? 1 : 0
    startupTiming["inputIsBuiltIn"] = route?.portType == .builtInMic ? 1 : 0
  }

  func startAudio(
    reusing reusable: LivePCMInputQueue? = nil,
    onError: @escaping @MainActor (String, String) -> Void
  ) throws {
    defer { writeStartupTiming() }
    markStartup("captureEntered")
    if let reusable {
      let bridge = LiveAudioTapBridge(liveLevel: liveLevel)
      if reusable.attachWarm(bridge) {
        pcmQueue = reusable
        sourceFormat = reusable.format
        tapBridge = bridge
        markStartup("warmQueueAttached")
        recordActiveRoute()
        observeAudioInterruptions(onError: onError)
        return
      }
      reusable.stop()
    }
    try configureAudioSession()
    if !deactivatesAudio {
      let bridge = LiveAudioTapBridge(liveLevel: liveLevel)
      do {
        let queue = try LivePCMInputQueue(
          sampleRate: AVAudioSession.sharedInstance().sampleRate, bridge: bridge)
        pcmQueue = queue
        try queue.prepare()
        markStartup("queuePrepared")
        try queue.start()
        markStartup("queueStarted")
        recordActiveRoute()
        sourceFormat = queue.format
        tapBridge = bridge
        observeAudioInterruptions(onError: onError)
        return
      } catch {
        // The former engine path remains a fallback for unsupported input hardware.
        pcmQueue?.stop()
        pcmQueue = nil
        bridge.stop()
        startupTiming["queueFailureCode"] = Double((error as NSError).code)
      }
    }
    let engine = AVAudioEngine()
    self.engine = engine
    let node = engine.inputNode
    let source = node.outputFormat(forBus: 0)
    guard source.sampleRate > 0, source.channelCount > 0 else {
      throw CocoaError(.featureUnsupported)
    }

    // Start capturing raw PCM before awaiting SpeechAnalyzer format negotiation so speech
    // spoken immediately on touch-down is never clipped.
    sourceFormat = source
    let bridge = LiveAudioTapBridge(liveLevel: liveLevel)
    tapBridge = bridge
    node.installTap(onBus: 0, bufferSize: 1024, format: source) { buffer, _ in
      bridge.handleTapBuffer(buffer)
    }
    tapInstalled = true
    markStartup("tapInstalled")
    engine.prepare()
    markStartup("enginePrepared")
    try engine.start()
    markStartup("engineStarted")
    observeAudioInterruptions(onError: onError)
  }

  func attachSpeech(
    _ initialSpeech: LiveAppleSpeechAnalyzer,
    vocabulary: [String],
    onText: @escaping @MainActor (String) -> Void
  ) async throws {
    guard !cancelled, !audioStopped, let source = sourceFormat, let bridge = tapBridge else {
      throw CancellationError()
    }
    var speech = initialSpeech
    self.speech = speech
    if let hinted = await LiveAppleSpeechAnalyzer.withVocabulary(locale: speech.locale, terms: vocabulary) {
      guard !cancelled, !audioStopped else { throw CancellationError() }
      speech.preparation?.cancel()
      speech = hinted
      self.speech = speech
    }
    let transcriber = speech.transcriber
    guard
      let format = await SpeechAnalyzer.bestAvailableAudioFormat(
        compatibleWith: [transcriber],
        considering: source
      )
    else {
      throw CocoaError(.featureUnsupported)
    }
    guard !cancelled, !audioStopped else { throw CancellationError() }

    let converter: AVAudioConverter?
    if source == format {
      converter = nil
    } else {
      guard let created = AVAudioConverter(from: source, to: format) else {
        throw CocoaError(.featureUnsupported)
      }
      converter = created
    }

    let (stream, continuation) = AsyncStream<AnalyzerInput>.makeStream(
      bufferingPolicy: .bufferingNewest(1024)
    )
    results = Task { [speech] in try await speech.collect(onText) }
    analysis = Task { [speech] in
      let preparedFormat = await speech.preparation?.value
      try Task.checkCancellation()
      let analyzer = speech.analyzer
      if preparedFormat != format {
        try await analyzer.prepareToAnalyze(in: format)
      }
      try Task.checkCancellation()
      if let lastSample = try await analyzer.analyzeSequence(stream) {
        try await analyzer.finalizeAndFinish(through: lastSample)
      } else {
        await analyzer.cancelAndFinishNow()
      }
    }
    guard bridge.attachStream(format: format, converter: converter, continuation: continuation) else {
      throw NSError(domain: "T3VoiceTranscription", code: 1, userInfo: [
        NSLocalizedDescriptionKey: "Speech model preparation took too long. Try recording again."
      ])
    }
  }

  func finish(retainQueue: ((LivePCMInputQueue) -> Bool)? = nil) async throws -> String {
    // Allow the final hardware tap buffer (~100 ms) and trailing silence to drain.
    try? await Task.sleep(for: .milliseconds(220))
    if cancelled { return "" }
    stopAudio(retainQueue: retainQueue)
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
    speech?.preparation?.cancel()
    await speech?.analyzer.cancelAndFinishNow()
  }

  func discardAudio() {
    cancelled = true
    stopAudio()
  }

  private func observeAudioInterruptions(
    onError: @escaping @MainActor (String, String) -> Void
  ) {
    let center = NotificationCenter.default
    let configObserver: NSObjectProtocol
    if let engine {
      configObserver = center.addObserver(
        forName: .AVAudioEngineConfigurationChange,
        object: engine, queue: nil
      ) { [weak self] _ in
        Task { @MainActor [weak self] in
          guard let self, !self.cancelled, !self.audioStopped else { return }
          self.stopAudio()
          onError("route-changed", "Audio input changed while recording.")
        }
      }
    } else {
      let inputUIDs = AVAudioSession.sharedInstance().currentRoute.inputs.map(\.uid)
      configObserver = center.addObserver(
        forName: AVAudioSession.routeChangeNotification,
        object: AVAudioSession.sharedInstance(), queue: nil
      ) { [weak self] _ in
        Task { @MainActor [weak self] in
          guard let self, !self.cancelled, !self.audioStopped,
            AVAudioSession.sharedInstance().currentRoute.inputs.map(\.uid) != inputUIDs else { return }
          self.stopAudio()
          onError("route-changed", "Audio input changed while recording.")
        }
      }
    }
    let interruptionObserver = center.addObserver(
      forName: AVAudioSession.interruptionNotification,
      object: AVAudioSession.sharedInstance(),
      queue: nil
    ) { [weak self] notification in
      let typeValue = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
      guard typeValue == AVAudioSession.InterruptionType.began.rawValue else { return }
      Task { @MainActor [weak self] in
        guard let self, !self.cancelled, !self.audioStopped else { return }
        self.stopAudio()
        onError("interrupted", "Voice recording was interrupted.")
      }
    }
    observers = [configObserver, interruptionObserver]
  }

  private func stopAudio(retainQueue: ((LivePCMInputQueue) -> Bool)? = nil) {
    guard !audioStopped else { return }
    audioStopped = true
    for observer in observers {
      NotificationCenter.default.removeObserver(observer)
    }
    observers.removeAll()
    if let queue = pcmQueue {
      queue.detach()
      if retainQueue?(queue) != true { queue.stop() }
    }
    pcmQueue = nil
    if let engine {
      if engine.isRunning { engine.stop() }
      if tapInstalled { engine.inputNode.removeTap(onBus: 0) }
      tapInstalled = false
      self.engine = nil
    }
    tapBridge?.stop()
    tapBridge = nil
    if deactivatesAudio {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
  }
}
