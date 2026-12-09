import AppIntents
internal import T3VoiceTranscription
import UIKit

struct AskT3Intent: AppIntent {
  static let title: LocalizedStringResource = "Ask T3"
  static let description = IntentDescription("Open a new conversation and start dictation.")
  static let openAppWhenRun = true
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

  @MainActor
  func perform() async throws -> some IntentResult {
    // Start the built-in microphone now; the new draft's dictation picks up the buffered audio.
    T3VoiceTranscriptionModule.beginAskT3Capture()
    let scheme = Bundle.main.bundleIdentifier ?? "com.yansim.t3yan"
    let url = URL(string: "\(scheme)://ask")!
    // This is the app target, not a widget extension. The same URL powers manual shortcuts.
    guard await UIApplication.shared.open(url) else {
      throw AskT3LaunchError.couldNotOpen
    }
    return .result()
  }
}

enum AskT3LaunchError: Error {
  case couldNotOpen
}

struct AskT3Shortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: AskT3Intent(),
      phrases: ["Ask \(.applicationName)"],
      shortTitle: "Ask T3",
      systemImageName: "mic.fill"
    )
  }
}
