import AVFoundation
import ExpoModulesCore
import WebRTC

/// Live voice's audio session. WebRTC applies its own session configuration when the call's audio
/// starts, which by default plays through the earpiece; this sets that configuration to a
/// speakerphone voice chat (play and record, voiceChat mode for echo cancellation, speaker unless
/// a headset is connected). The app's audio-session owner still activates and releases it.
public final class T3LiveVoiceAudioModule: Module {
  public func definition() -> ModuleDefinition {
    Name("T3LiveVoiceAudio")

    Function("configureSpeakerVoiceChat") { () in
      let configuration = RTCAudioSessionConfiguration.webRTC()
      configuration.category = AVAudioSession.Category.playAndRecord.rawValue
      configuration.mode = AVAudioSession.Mode.voiceChat.rawValue
      configuration.categoryOptions = [.defaultToSpeaker, .allowBluetoothHFP]
      RTCAudioSessionConfiguration.setWebRTC(configuration)
    }
  }
}
