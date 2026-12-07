import AVKit
import ExpoModulesCore
import SwiftUI
import T3VoiceTranscription
import PhotosUI
import UniformTypeIdentifiers
import UIKit

final class T3PresentationSources {
  private class Entry {
    weak var view: UIView?
    init(_ view: UIView) { self.view = view }
  }

  /// The same file embedded twice registers twice; removing one copy keeps the other.
  private var entries: [String: [Entry]] = [:]

  func register(_ view: UIView, identifier: String) {
    var list = (entries[identifier] ?? []).filter { $0.view != nil && $0.view !== view }
    list.append(Entry(view))
    entries[identifier] = list
  }

  func remove(_ view: UIView, identifier: String) {
    let list = (entries[identifier] ?? []).filter { $0.view != nil && $0.view !== view }
    entries[identifier] = list.isEmpty ? nil : list
  }

  func view(for identifier: String) -> UIView? {
    let views = (entries[identifier] ?? []).compactMap(\.view)
    // Prefer an on-screen copy, the latest first; use the child bounds, not the wrapper's stretched ones.
    let source = views.last(where: { view in
      guard let window = view.window else { return false }
      return window.bounds.intersects(view.convert(view.bounds, to: window))
    }) ?? views.last
    return source?.subviews.first
  }
}

final class T3PresentationSourceView: ExpoView {
  weak var sources: T3PresentationSources?
  var identifier = "" {
    didSet {
      sources?.remove(self, identifier: oldValue)
      if !identifier.isEmpty { sources?.register(self, identifier: identifier) }
    }
  }

  deinit {
    sources?.remove(self, identifier: identifier)
  }
}

final class T3ContextSheetSizeView: ExpoView {
  var contentHeight: CGFloat = 0 {
    didSet { updateSheet() }
  }
  private weak var configuredSheet: UISheetPresentationController?
  private var appliedHeight: CGFloat = 0

  override func didMoveToWindow() {
    super.didMoveToWindow()
    // The modal's presentation controller is attached after the content view.
    DispatchQueue.main.async { [weak self] in self?.updateSheet() }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    updateSheet()
  }

  private func updateSheet() {
    guard window != nil, contentHeight > 0 else { return }
    var responder: UIResponder? = self
    while let current = responder {
      if let controller = current as? UIViewController,
         controller.presentingViewController != nil,
         let sheet = controller.sheetPresentationController {
        guard configuredSheet !== sheet || abs(appliedHeight - contentHeight) > 1 else { return }
        configuredSheet = sheet
        appliedHeight = contentHeight
        let height = contentHeight
        let identifier = UISheetPresentationController.Detent.Identifier("t3-context-content")
        sheet.animateChanges {
          sheet.detents = [.custom(identifier: identifier) { context in
            min(height, context.maximumDetentValue * 0.92)
          }]
          sheet.selectedDetentIdentifier = identifier
          sheet.prefersGrabberVisible = true
          sheet.prefersScrollingExpandsWhenScrolledToEdge = false
        }
        return
      }
      responder = current.next
    }
  }
}

func presentFileShare(
  url: URL,
  title: String,
  source: UIView?,
  presenter: UIViewController,
  promise: Promise
) throws {
  guard url.isFileURL, FileManager.default.isReadableFile(atPath: url.path) else {
    throw NSError(
      domain: "T3NativePresentation",
      code: 1,
      userInfo: [NSLocalizedDescriptionKey: "The file is no longer available."]
    )
  }

  guard let origin = source ?? presenter.view else {
    throw NSError(
      domain: "T3NativePresentation",
      code: 2,
      userInfo: [NSLocalizedDescriptionKey: "The presenting screen is no longer open."]
    )
  }

  let activity = UIActivityViewController(activityItems: [url], applicationActivities: nil)
  activity.title = title
  activity.overrideUserInterfaceStyle = source?.traitCollection.userInterfaceStyle
    ?? presenter.traitCollection.userInterfaceStyle
  activity.completionWithItemsHandler = { _, _, _, _ in promise.resolve(nil) }
  if presenter.traitCollection.userInterfaceIdiom == .pad {
    activity.popoverPresentationController?.sourceView = origin
    activity.popoverPresentationController?.sourceRect = source?.bounds
      ?? CGRect(x: origin.bounds.midX, y: origin.bounds.midY, width: 1, height: 1)
  } else {
    // Let UIKit adapt the remote share scene to the phone, not an anchored popover.
    activity.modalPresentationStyle = .automatic
  }
  presenter.present(activity, animated: true)
}

final class T3AttachmentGallery: NSObject, PHPickerViewControllerDelegate, UISheetPresentationControllerDelegate {
  let picker: PHPickerViewController
  private var onFinish: (([PHPickerResult]) -> Void)?

  init(limit: Int, allowsVideos: Bool, onFinish: @escaping ([PHPickerResult]) -> Void) {
    var configuration = PHPickerConfiguration(photoLibrary: .shared())
    configuration.filter = allowsVideos ? .any(of: [.images, .videos]) : .images
    configuration.selectionLimit = limit
    configuration.selection = .ordered
    configuration.preferredAssetRepresentationMode = .current
    picker = PHPickerViewController(configuration: configuration)
    self.onFinish = onFinish
    super.init()
    picker.modalPresentationStyle = .pageSheet
    if let sheet = picker.sheetPresentationController {
      sheet.detents = [.large()]
      sheet.prefersGrabberVisible = true
      sheet.delegate = self
    }
    picker.delegate = self
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true) { self.complete(results) }
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    complete([])
  }

  private func complete(_ results: [PHPickerResult]) {
    let callback = onFinish
    onFinish = nil
    callback?(results)
  }

  static func export(_ results: [PHPickerResult]) async -> (assets: [[String: Any]], failed: Int) {
    var assets: [[String: Any]] = []
    for result in results {
      let provider = result.itemProvider
      guard let identifier = provider.registeredTypeIdentifiers.first(where: {
        guard let type = UTType($0) else { return false }
        return type.conforms(to: .image) || type.conforms(to: .movie)
      }), let type = UTType(identifier) else { continue }
      let asset = await withCheckedContinuation { (continuation: CheckedContinuation<[String: Any]?, Never>) in
        provider.loadFileRepresentation(forTypeIdentifier: identifier) { url, _ in
          guard let url else {
            continuation.resume(returning: nil)
            return
          }
          let name = url.lastPathComponent
          let cache = FileManager.default.temporaryDirectory
            .appendingPathComponent("t3-gallery-" + UUID().uuidString + "-" + name)
          do {
            try FileManager.default.copyItem(at: url, to: cache)
            continuation.resume(returning: [
              "uri": cache.absoluteString,
              "fileName": name,
              "mimeType": UTType(filenameExtension: url.pathExtension)?.preferredMIMEType
                ?? type.preferredMIMEType ?? "application/octet-stream",
              "type": type.conforms(to: .movie) ? "video" : "image",
            ])
          } catch {
            continuation.resume(returning: nil)
          }
        }
      }
      if let asset { assets.append(asset) }
    }
    return (assets, results.count - assets.count)
  }
}

@MainActor
final class T3DraftPhotoPickerController: UIHostingController<T3DraftPhotoPicker>, UISheetPresentationControllerDelegate {
  private var onFinish: (([[String: Any]], Int, String, Bool) -> Void)?

  init(
    limit: Int, allowsVideos: Bool, limitedAccess: Bool, sendLabel: String?,
    vocabulary: [String], speech: T3VoiceTranscriptionModule?,
    onFinish: @escaping ([[String: Any]], Int, String, Bool) -> Void,
    onUseSystemPicker: @escaping () -> Void
  ) {
    self.onFinish = onFinish
    let actions = T3DraftPhotoPickerActions()
    super.init(rootView: T3DraftPhotoPicker(
      limit: limit, allowsVideos: allowsVideos, limitedAccess: limitedAccess, sendLabel: sendLabel,
      vocabulary: vocabulary, speech: speech, actions: actions
    ))
    actions.finish = { [weak self] assets, failed, caption, send in
      guard let self else { return }
      dismiss(animated: true) { self.complete(assets, failed, caption, send) }
    }
    actions.useSystemPicker = { [weak self] in
      guard let self else { return }
      self.onFinish = nil
      dismiss(animated: true, completion: onUseSystemPicker)
    }
    modalPresentationStyle = .pageSheet
    sheetPresentationController?.detents = [.large()]
    sheetPresentationController?.prefersGrabberVisible = true
    sheetPresentationController?.delegate = self
  }

  @MainActor required dynamic init?(coder: NSCoder) { nil }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    complete([], 0, "", false)
  }

  private func complete(_ assets: [[String: Any]], _ failed: Int, _ caption: String, _ send: Bool) {
    let callback = onFinish
    onFinish = nil
    callback?(assets, failed, caption, send)
  }
}

@MainActor
final class T3DraftPhotoPickerActions {
  var finish: ([[String: Any]], Int, String, Bool) -> Void = { _, _, _, _ in }
  var useSystemPicker: () -> Void = {}
}

@MainActor
struct T3DraftPhotoPicker: View {
  let limit: Int
  let limitedAccess: Bool
  let sendLabel: String?
  let actions: T3DraftPhotoPickerActions
  private let speech: T3VoiceTranscriptionModule?
  private let vocabulary: [String]
  @State private var selected = [PHAsset]()
  @State private var preview: Preview?
  // Starts at the bottom edge; onAppear then lands exactly on the newest item, since a lazy
  // grid's estimated height alone leaves a large library short of the bottom.
  @State private var gridPosition = ScrollPosition(edge: .bottom)
  @State private var gridPinnedToBottom = true
  @State private var caption = ""
  @State private var dictatedText = ""
  @State private var dictationPhase = DictationPhase.idle
  @State private var dictationTask: Task<Void, Never>?
  @State private var dictationError: String?
  @State private var micTouch: Date?
  @GestureState private var micGestureActive = false
  @State private var micCancelArmed = false
  @State private var micStopTap = false
  @State private var micLockedThisGesture = false
  @State private var addAfterStarting = false
  @State private var reviewAfterStarting = false
  private let micDownFeedback = UIImpactFeedbackGenerator(style: .heavy)
  private let micUpFeedback = UIImpactFeedbackGenerator(style: .rigid)
  @Environment(\.scenePhase) private var scenePhase

  private enum DictationPhase {
    case idle, starting, recording, finishing, cancelling
  }
  @State private var composerWidth: CGFloat = 0
  @State private var exporting = false
  private let media: PHFetchResult<PHAsset>
  @FocusState private var captionFocused: Bool

  struct Preview: Identifiable {
    let asset: PHAsset
    var id: String { asset.localIdentifier }
  }

  init(
    limit: Int, allowsVideos: Bool, limitedAccess: Bool, sendLabel: String?,
    vocabulary: [String], speech: T3VoiceTranscriptionModule?, actions: T3DraftPhotoPickerActions
  ) {
    self.speech = speech
    self.vocabulary = vocabulary
    self.limit = limit
    self.limitedAccess = limitedAccess
    self.sendLabel = sendLabel
    self.actions = actions
    let options = PHFetchOptions()
    options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
    let types: [Int] = allowsVideos
      ? [PHAssetMediaType.image.rawValue, PHAssetMediaType.video.rawValue]
      : [PHAssetMediaType.image.rawValue]
    options.predicate = NSPredicate(format: "mediaType IN %@", types)
    media = PHAsset.fetchAssets(with: options)
  }

  var body: some View {
    NavigationStack {
      ZStack {
        if media.count == 0 {
          ContentUnavailableView("No photos or videos", systemImage: "photo.on.rectangle")
        } else {
          // Oldest first, opening at the bottom so the newest photos sit next to the thumb
          // and scrolling up goes further back, as in Photos and Messages. The grid stays
          // mounted under the preview so Back returns to the same place.
          ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 6)], spacing: 6) {
              ForEach(0..<media.count, id: \.self) { index in
                tile(media.object(at: index))
              }
            }
            .padding(10)
          }
          .scrollPosition($gridPosition)
          .defaultScrollAnchor(.bottom, for: .initialOffset)
          .defaultScrollAnchor(.bottom, for: .sizeChanges)
          .onScrollPhaseChange { oldPhase, phase, context in
            if phase == .idle && (oldPhase == .interacting || oldPhase == .decelerating) {
              let geometry = context.geometry
              gridPinnedToBottom = geometry.contentOffset.y + geometry.containerSize.height
                >= geometry.contentSize.height + geometry.contentInsets.bottom - 16
            }
          }
          .onAppear {
            guard media.count > 0 else { return }
            gridPosition.scrollTo(id: media.count - 1, anchor: .bottom)
          }
          .scrollDismissesKeyboard(.interactively)
          .opacity(preview == nil ? 1 : 0)
          .allowsHitTesting(preview == nil)
          .accessibilityHidden(preview != nil)
        }
        if let preview {
          previewBody(preview.asset)
        }
      }
      .navigationTitle(preview == nil ? "Photo library" : "Preview")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarLeading) {
          if preview != nil {
            Button("Back", systemImage: "chevron.left") {
              captionFocused = false
              preview = nil
            }
            .disabled(exporting)
          } else {
            Button("Cancel") { actions.finish([], 0, "", false) }.disabled(exporting)
          }
        }
        if limitedAccess {
          ToolbarItem(placement: .topBarTrailing) {
            Button("Browse all", systemImage: "photo.on.rectangle", action: actions.useSystemPicker)
              .disabled(exporting)
          }
        }
      }
      .safeAreaInset(edge: .bottom, spacing: 0) {
        footer
          .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { _ in
            if gridPinnedToBottom && preview == nil { gridPosition.scrollTo(edge: .bottom) }
          }
      }
    }
    .interactiveDismissDisabled(exporting)
    .onDisappear { cancelDictation(keepPartial: true) }
    .onChange(of: scenePhase) { _, phase in
      if phase == .background { cancelDictation(keepPartial: true) }
    }
  }

  private var showsCaption: Bool {
    preview != nil || !selected.isEmpty || dictationPhase != .idle
  }

  @ViewBuilder private var footer: some View {
    // A sending picker has no button below the caption, so it has no footer until a selection.
    if sendLabel == nil || showsCaption || exporting {
      footerContent
    }
  }

  private var expandedCaption: Bool {
    guard !caption.isEmpty else { return false }
    let width = (caption as NSString).size(withAttributes: [
      .font: UIFont.preferredFont(forTextStyle: .body)
    ]).width
    return caption.contains("\n") || width > max(1, composerWidth - captionControlsWidth - 32)
  }

  private var activeDictation: Bool { dictationPhase != .idle }

  private var footerContent: some View {
    VStack(spacing: 8) {
      if showsCaption {
        ZStack(alignment: .bottomTrailing) {
          VStack(spacing: 0) {
            if activeDictation {
              liveTranscript()
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.bottom, 44)
            } else {
              TextField("Message", text: $caption, axis: .vertical)
                .focused($captionFocused)
                .lineLimit(1...4)
                .padding(.leading, 16)
                .padding(.trailing, expandedCaption ? 16 : captionControlsWidth + 8)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .padding(.bottom, expandedCaption ? 44 : 0)
                .disabled(exporting)
            }
          }
          HStack(spacing: 0) {
            if activeDictation {
              Button("Cancel dictation", systemImage: "xmark") { cancelDictation() }
                .labelStyle(.iconOnly)
                .frame(width: 44, height: 44)
                .buttonStyle(.plain)
              Text(micCancelArmed ? "Release to cancel" : micTouch != nil ? holdHint : dictationStatus)
                .font(.caption)
                .lineLimit(1)
                .foregroundStyle(micCancelArmed ? Color.red : Color.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityAddTraits(.updatesFrequently)
            } else {
              Spacer(minLength: 0)
            }
            if #available(iOS 26, *), let speech, speech.supportsCaptionDictation {
              dictationZone(speech)
            }
            if let sendLabel { sendButton(sendLabel) }
          }
          .frame(height: 44)
        }
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { composerWidth = $0 }
        .background(.background, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay {
          RoundedRectangle(cornerRadius: 16, style: .continuous)
            .strokeBorder(activeDictation ? Color.accentColor : Color.secondary.opacity(0.25), lineWidth: 1)
        }
        if let dictationError {
          Text(dictationError).font(.footnote).foregroundStyle(.secondary)
        }
      }
      if exporting {
        ProgressView("Preparing attachments")
          .frame(maxWidth: .infinity, minHeight: 44)
      } else if sendLabel == nil {
        Button { completeSelection(send: false) } label: { draftButtonLabel }
          .buttonStyle(.borderedProminent)
          .controlSize(.large)
          .disabled(selectionActionsDisabled)
      }
    }
    .padding(.horizontal, 16)
    .padding(.top, 8)
    .padding(.bottom, 8)
    .background(Color(.systemBackground))
  }

  private var dictationStatus: String {
    switch dictationPhase {
    case .starting: return "Preparing…"
    case .recording: return "Recording"
    case .finishing: return "Transcribing…"
    case .cancelling: return "Cancelling…"
    case .idle: return ""
    }
  }

  private var draftButtonLabel: some View {
    Group {
      if selected.count > 1 {
        Text("Add \(selected.count) to draft")
      } else {
        Text("Add to draft")
      }
    }
    .font(.headline)
    .frame(maxWidth: .infinity, minHeight: 28)
  }

  private var holdHint: String {
    "Release to " + (sendLabel?.lowercased() ?? "add") + " · ↑ Lock · ← Cancel"
  }

  /// The composer's round send arrow; `label` says whether it sends, queues or steers.
  private func sendButton(_ label: String) -> some View {
    let disabled = selectionActionsDisabled || exporting
    return Button { completeSelection(send: true) } label: {
      Image(systemName: "arrow.up")
        .font(.system(size: 16, weight: .semibold))
        .foregroundStyle(.white)
        .frame(width: 36, height: 36)
        .background(Color.accentColor, in: Circle())
        .frame(width: 44, height: 44)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .opacity(disabled ? 0.4 : 1)
    .disabled(disabled)
    .accessibilityLabel(label)
    .padding(.trailing, 4)
  }

  private var selectionActionsDisabled: Bool {
    (dictationPhase != .idle && dictationPhase != .recording)
      || micTouch != nil || (selected.isEmpty && preview == nil)
  }

  private func completeSelection(send: Bool) {
    if #available(iOS 26, *), let speech, dictationPhase == .recording {
      finishDictation(speech, attach: true, send: send)
    } else {
      addAttachmentsToDraft(send: send)
    }
  }

  private func combinedCaption(_ transcript: String) -> String {
    guard !transcript.isEmpty else { return caption }
    let separator = caption.isEmpty || caption.last?.isWhitespace == true ? "" : " "
    return caption + separator + transcript
  }

  /// Words start at the top and fill the box; `clearing` is the buttons' bottom corner.
  private func liveTranscript(clearing: CGSize = .zero) -> some View {
    let transcript = combinedCaption(dictatedText)
    return T3DictationText(text: transcript.isEmpty ? "Listening…" : transcript, corner: clearing)
      .fixedSize(horizontal: false, vertical: true)
  }

  private func addAttachmentsToDraft(send: Bool = false) {
    let assets = selected.isEmpty ? preview.map { [$0.asset] } ?? [] : selected
    guard !assets.isEmpty else { return }
    captionFocused = false
    exporting = true
    Task {
      let exported = await T3DraftPhotoExport.run(assets)
      exporting = false
      actions.finish(exported.assets, exported.failed, caption, send)
    }
  }

  private var captionControlsWidth: CGFloat {
    if #available(iOS 26, *), let speech, speech.supportsCaptionDictation {
      return sendLabel == nil ? 44 : 92
    }
    return sendLabel == nil ? 0 : 48
  }

  /// The 36-point mic sits inside a comfortable hit target at the caption's bottom-right.
  @available(iOS 26, *)
  private func dictationZone(_ speech: T3VoiceTranscriptionModule) -> some View {
    let pressed = micTouch != nil
    let handsFree = activeDictation && !pressed
    return ZStack {
      Color.clear
      Image(systemName: handsFree ? "stop.fill" : "mic.fill")
        .font(.system(size: 16, weight: .semibold))
        .foregroundStyle(pressed ? Color.white : Color.accentColor)
        .frame(width: 36, height: 36)
        .background(
          micCancelArmed
            ? Color.red
            : pressed ? Color.accentColor : Color(.secondarySystemFill),
          in: Circle())
        .scaleEffect(pressed ? 1.06 : 1)
    }
    .frame(width: 44, height: 44)
    .animation(.easeOut(duration: 0.12), value: pressed)
    .contentShape(Rectangle())
    .gesture(
      DragGesture(minimumDistance: 0, coordinateSpace: .global)
        .updating($micGestureActive) { _, active, _ in active = true }
        .onChanged { value in
          if micTouch == nil {
            guard !micLockedThisGesture else { return }
            if dictationPhase == .recording || dictationPhase == .starting { micStopTap = true; return }
            guard dictationPhase == .idle else { return }
            micTouch = value.time
            micPressFeedback(down: true)
            startDictation(speech)
          }
          let x = value.translation.width
          micCancelArmed = x <= (micCancelArmed ? -48 : -64)
          if !micCancelArmed, value.translation.height <= -48 {
            micLockedThisGesture = true
            micTouch = nil
          }
        }
        .onEnded { value in
          defer { micStopTap = false; micLockedThisGesture = false }
          if micStopTap {
            if dictationPhase == .recording { finishDictation(speech) }
            else if dictationPhase == .starting { reviewAfterStarting = true }
            return
          }
          guard let started = micTouch else { return }
          micTouch = nil
          micPressFeedback(down: false)
          if micCancelArmed {
            cancelDictation()
          } else if value.time.timeIntervalSince(started) >= 0.17 {
            if dictationPhase == .recording {
              finishDictation(speech, attach: true)
            } else if dictationPhase == .starting {
              addAfterStarting = true
            }
          }
        }
    )
    .onChange(of: micGestureActive) { _, active in
      if !active && micTouch != nil {
        micTouch = nil
        if micCancelArmed { cancelDictation() }
      }
    }
    .onAppear { micDownFeedback.prepare(); micUpFeedback.prepare() }
    .accessibilityAddTraits(.isButton)
    .accessibilityLabel(handsFree ? "Finish dictation" : "Start dictation")
    .accessibilityAction {
      if dictationPhase == .recording { finishDictation(speech) }
      else if dictationPhase == .starting { reviewAfterStarting = true }
      else if dictationPhase == .idle { startDictation(speech) }
    }
    .disabled(exporting)
  }

  private func micPressFeedback(down: Bool) {
    guard T3AppHaptics.enabled else { return }
    if down {
      micDownFeedback.impactOccurred(intensity: 1)
      micDownFeedback.prepare()
    } else {
      micUpFeedback.impactOccurred(intensity: 0.7)
      micUpFeedback.prepare()
    }
  }

  @available(iOS 26, *)
  private func startDictation(_ speech: T3VoiceTranscriptionModule) {
    captionFocused = false
    dictationError = nil
    micStopTap = false
    micLockedThisGesture = false
    addAfterStarting = false
    reviewAfterStarting = false
    dictationPhase = .starting
    dictationTask = Task {
      do {
        let allowed = await AVAudioApplication.requestRecordPermission()
        try Task.checkCancellation()
        guard allowed else {
          dictationError = "Allow microphone access in Settings to dictate a message."
          dictationPhase = .idle
          return
        }
        try await speech.startCaptionDictation(
          locale: Locale.current,
          vocabulary: vocabulary,
          onText: { text in
            if dictationPhase != .idle && dictationPhase != .cancelling { dictatedText = text }
          },
          onError: { _, message in
            guard dictationPhase != .idle, dictationPhase != .cancelling else { return }
            dictationError = message
            cancelDictation(keepPartial: true)
          }
        )
        try Task.checkCancellation()
        dictationPhase = .recording
        if addAfterStarting {
          addAfterStarting = false
          finishDictation(speech, attach: true)
        } else if reviewAfterStarting {
          reviewAfterStarting = false
          finishDictation(speech)
        }
      } catch {
        guard !Task.isCancelled else { return }
        dictationError = error.localizedDescription
        dictationPhase = .idle
      }
    }
  }

  @available(iOS 26, *)
  private func finishDictation(
    _ speech: T3VoiceTranscriptionModule, attach: Bool = false, send: Bool? = nil
  ) {
    dictationPhase = .finishing
    dictationTask = Task {
      do {
        let transcript = try await speech.finishCaptionDictation()
        try Task.checkCancellation()
        let words = transcript.isEmpty ? dictatedText : transcript
        caption = combinedCaption(words)
        dictatedText = ""
        dictationPhase = .idle
        let hasWords = !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if hasWords {
          if T3AppHaptics.enabled { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
        }
        // No explicit button means a released hold: it sends, or queues or steers, like the composer's.
        if attach && (hasWords || send != nil) {
          addAttachmentsToDraft(send: send ?? (sendLabel != nil))
        }
        return
      } catch {
        guard !Task.isCancelled else { return }
        caption = combinedCaption(dictatedText)
        dictationError = error.localizedDescription
      }
      dictatedText = ""
      dictationPhase = .idle
    }
  }

  private func cancelDictation(keepPartial: Bool = false) {
    micTouch = nil
    micCancelArmed = false
    addAfterStarting = false
    reviewAfterStarting = false
    guard dictationPhase != .idle, dictationPhase != .cancelling else { return }
    dictationTask?.cancel()
    if keepPartial { caption = combinedCaption(dictatedText) }
    dictatedText = ""
    if #available(iOS 26, *), let speech {
      dictationPhase = .cancelling
      Task {
        await speech.cancelCaptionDictation()
        dictationPhase = .idle
      }
    } else {
      dictationPhase = .idle
    }
  }

  private func tile(_ asset: PHAsset) -> some View {
    Color.secondary.opacity(0.12)
      .aspectRatio(1, contentMode: .fit)
      .overlay {
        Button {
          captionFocused = false
          preview = Preview(asset: asset)
        } label: {
          GeometryReader { geometry in
            T3DraftPhotoImage(asset: asset, preview: false)
              .frame(width: geometry.size.width, height: geometry.size.height)
              .clipped()
          }
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(asset.mediaType == .video ? "Preview video" : "Preview photo")
      }
      .overlay(alignment: .topTrailing) { selectionButton(asset) }
      .overlay(alignment: .bottomLeading) {
        if asset.mediaType == .video {
          Image(systemName: "video.fill")
            .font(.caption)
            .padding(6)
            .background(.black.opacity(0.65), in: Capsule())
            .foregroundStyle(.white)
            .padding(5)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
      }
      .clipShape(.rect(cornerRadius: 8))
      .disabled(exporting)
  }

  private func previewBody(_ asset: PHAsset) -> some View {
    ZStack {
      Color.black
      if asset.mediaType == .video {
        T3DraftVideoPreview(asset: asset)
      } else {
        T3DraftPhotoImage(asset: asset, preview: true)
      }
    }
    .overlay(alignment: .topTrailing) { selectionButton(asset).padding(8) }
  }

  private func selectionButton(_ asset: PHAsset) -> some View {
    let index = selected.firstIndex { $0.localIdentifier == asset.localIdentifier }
    let number = index.map { $0 + 1 }
    return Button {
      if let index {
        selected.remove(at: index)
      } else if selected.count < limit {
        selected.append(asset)
      }
    } label: {
      ZStack {
        Circle().fill(number == nil ? Color.black.opacity(0.60) : Color.accentColor)
        Circle().strokeBorder(.white, lineWidth: 1.5)
        if let number {
          Text(number, format: .number).font(.caption.bold()).foregroundStyle(.white)
        }
      }
      .frame(width: 25, height: 25)
      .frame(width: 44, height: 44)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(number == nil ? "Select attachment" : "Remove selection")
    .accessibilityValue(number.map { String($0) } ?? "")
    .accessibilityAddTraits(number == nil ? [] : .isSelected)
    .disabled(exporting || (number == nil && selected.count >= limit))
  }
}

/// SwiftUI text cannot wrap around a corner, and the newest lines share theirs with the buttons.
private struct T3DictationText: UIViewRepresentable {
  let text: String
  let corner: CGSize

  func makeUIView(context: Context) -> T3CornerWrappingTextView {
    let view = T3CornerWrappingTextView(usingTextLayoutManager: false)
    view.isEditable = false
    view.isSelectable = false
    view.isUserInteractionEnabled = false
    view.backgroundColor = .clear
    view.font = .preferredFont(forTextStyle: .body)
    view.adjustsFontForContentSizeCategory = true
    view.textColor = .label
    view.textContainerInset = UIEdgeInsets(top: 10, left: 11, bottom: 8, right: 11)
    return view
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: T3CornerWrappingTextView, context: Context) -> CGSize? {
    guard let width = proposal.width, width > 0 else { return nil }
    return CGSize(width: width, height: uiView.transcriptHeight(text, width: width, corner: corner))
  }

  func updateUIView(_ view: T3CornerWrappingTextView, context: Context) {
    view.transcript = text
    view.accessibilityLabel = text
    view.corner = corner
    view.setNeedsLayout()
  }
}

/// Shows the newest whole lines of `transcript`, wrapped around `corner`.
private final class T3CornerWrappingTextView: UITextView {
  var transcript = ""
  var corner = CGSize.zero
  private var laidOut: (transcript: String, size: CGSize, corner: CGSize)?

  override func layoutSubviews() {
    super.layoutSubviews()
    guard bounds.width > 0 else { return }
    if let laidOut, laidOut == (transcript, bounds.size, corner) { return }
    laidOut = (transcript, bounds.size, corner)
    // Scrolling stays enabled so lines past the box are still laid out and counted.
    defer { contentOffset = .zero }
    text = transcript
    applyCorner(to: textContainer, width: bounds.width, height: bounds.height, corner: corner)
    let overflow = fittedHeight() - bounds.height
    guard overflow > 0.5 else { return }
    // Drop the lines that do not fit rather than scroll, which would cut one in half. Lines
    // break the same way when the text starts at a former line start.
    var start: Int?
    let all = NSRange(location: 0, length: layoutManager.numberOfGlyphs)
    layoutManager.enumerateLineFragments(forGlyphRange: all) { rect, _, _, glyphs, stop in
      if rect.minY >= overflow - 0.5 {
        start = self.layoutManager.characterIndexForGlyph(at: glyphs.location)
        stop.pointee = true
      }
    }
    guard let start else { return }
    text = (transcript as NSString).substring(from: start)
    // The exclusion remains anchored to the visible corner even while old text is trimmed.
    layoutManager.ensureLayout(for: textContainer)
  }

  func transcriptHeight(_ text: String, width: CGFloat, corner: CGSize) -> CGFloat {
    let font = self.font ?? .preferredFont(forTextStyle: .body)
    let storage = NSTextStorage(string: text, attributes: [.font: font])
    let manager = NSLayoutManager()
    let container = NSTextContainer(size: CGSize(
      width: max(1, width - textContainerInset.left - textContainerInset.right),
      height: .greatestFiniteMagnitude))
    container.lineFragmentPadding = textContainer.lineFragmentPadding
    storage.addLayoutManager(manager)
    manager.addTextContainer(container)
    let padding = textContainerInset.top + textContainerInset.bottom
    func neededHeight() -> CGFloat {
      manager.ensureLayout(for: container)
      return ceil(manager.usedRect(for: container).maxY + padding)
    }
    let maximum = max(128, ceil(font.lineHeight + padding))
    var height = min(maximum, max(44, neededHeight()))
    // Try the smallest height first: wrapping at a fixed bottom corner may require another line.
    while height < maximum {
      applyCorner(to: container, width: width, height: height, corner: corner)
      let needed = neededHeight()
      if needed <= height { break }
      height = min(maximum, height + ceil(font.lineHeight))
    }
    return height
  }

  private func applyCorner(to container: NSTextContainer, width: CGFloat, height: CGFloat, corner: CGSize) {
    guard corner != .zero else {
      container.exclusionPaths = []
      return
    }
    let contentWidth = width - textContainerInset.left - textContainerInset.right
    let reserved = max(0, corner.width - textContainerInset.right)
    container.exclusionPaths = [UIBezierPath(rect: CGRect(
      x: max(0, contentWidth - reserved),
      y: max(0, height - corner.height - textContainerInset.top),
      width: reserved, height: corner.height))]
  }

  private func fittedHeight() -> CGFloat {
    layoutManager.ensureLayout(for: textContainer)
    return layoutManager.usedRect(for: textContainer).maxY + textContainerInset.top
      + textContainerInset.bottom
  }
}

private struct T3DraftPhotoImage: View {
  let asset: PHAsset
  let preview: Bool
  @State private var image: UIImage?
  @State private var request: PHImageRequestID?
  @State private var unavailable = false

  var body: some View {
    ZStack {
      Color.clear
      if let image {
        Image(uiImage: image).resizable().aspectRatio(contentMode: preview ? .fit : .fill)
      } else if unavailable {
        Image(systemName: "photo").foregroundStyle(.secondary)
      } else if preview {
        ProgressView().tint(.white)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .accessibilityHidden(true)
    .onAppear {
      let options = PHImageRequestOptions()
      options.deliveryMode = preview ? .highQualityFormat : .opportunistic
      options.isNetworkAccessAllowed = true
      options.resizeMode = .fast
      let side: CGFloat = preview ? 1800 : 360
      request = PHImageManager.default().requestImage(
        for: asset, targetSize: CGSize(width: side, height: side),
        contentMode: preview ? .aspectFit : .aspectFill, options: options
      ) { result, info in
        guard info?[PHImageCancelledKey] as? Bool != true else { return }
        let degraded = info?[PHImageResultIsDegradedKey] as? Bool == true
        DispatchQueue.main.async {
          if let result {
            image = result
            unavailable = false
          } else if !degraded && image == nil {
            unavailable = true
          }
        }
      }
    }
    .onDisappear {
      if let request { PHImageManager.default().cancelImageRequest(request) }
    }
  }
}

private struct T3DraftVideoPreview: View {
  let asset: PHAsset
  @State private var player: AVPlayer?
  @State private var request: PHImageRequestID?
  @State private var unavailable = false

  var body: some View {
    Group {
      if let player {
        VideoPlayer(player: player)
      } else if unavailable {
        Text("Video unavailable").foregroundStyle(.white)
      } else {
        ProgressView().tint(.white)
      }
    }
    .onAppear {
      let options = PHVideoRequestOptions()
      options.isNetworkAccessAllowed = true
      request = PHImageManager.default().requestPlayerItem(forVideo: asset, options: options) { item, info in
        guard info?[PHImageCancelledKey] as? Bool != true else { return }
        DispatchQueue.main.async {
          player = item.map { AVPlayer(playerItem: $0) }
          unavailable = item == nil
        }
      }
    }
    .onDisappear {
      if let request { PHImageManager.default().cancelImageRequest(request) }
      player?.pause()
    }
  }
}

private enum T3DraftPhotoExport {
  static func run(_ assets: [PHAsset]) async -> (assets: [[String: Any]], failed: Int) {
    var exported = [[String: Any]]()
    for asset in assets {
      if let payload = await export(asset) { exported.append(payload) }
    }
    return (exported, assets.count - exported.count)
  }

  private static func export(_ asset: PHAsset) async -> [String: Any]? {
    let isVideo = asset.mediaType == .video
    let resourceType: PHAssetResourceType = isVideo ? .video : .photo
    let sourceName = PHAssetResource.assetResources(for: asset).first { $0.type == resourceType }?.originalFilename
    let stem = sourceName.map { URL(fileURLWithPath: $0).deletingPathExtension().lastPathComponent }
      ?? (isVideo ? "Video" : "Photo")
    let directory = FileManager.default.temporaryDirectory
    let temporaryStem = "t3-gallery-" + UUID().uuidString + "-" + stem
    let file: URL
    let type: UTType
    if isVideo {
      let options = PHVideoRequestOptions()
      options.isNetworkAccessAllowed = true
      options.version = .current
      let session = await withCheckedContinuation { continuation in
        PHImageManager.default().requestExportSession(
          forVideo: asset, options: options, exportPreset: AVAssetExportPresetPassthrough
        ) { session, _ in continuation.resume(returning: session) }
      }
      guard let session, let fileType = session.supportedFileTypes.first(where: { $0 == .mov || $0 == .mp4 }) else { return nil }
      type = fileType == .mov ? .quickTimeMovie : .mpeg4Movie
      file = directory.appendingPathComponent(temporaryStem).appendingPathExtension(type.preferredFilenameExtension ?? "mov")
      do {
        try await session.export(to: file, as: fileType)
      } catch {
        try? FileManager.default.removeItem(at: file)
        return nil
      }
    } else {
      let options = PHImageRequestOptions()
      options.isNetworkAccessAllowed = true
      let result: (Data?, String?) = await withCheckedContinuation { continuation in
        PHImageManager.default().requestImageDataAndOrientation(for: asset, options: options) { data, type, _, _ in
          continuation.resume(returning: (data, type))
        }
      }
      guard let data = result.0, let identifier = result.1, let imageType = UTType(identifier) else { return nil }
      type = imageType
      file = directory.appendingPathComponent(temporaryStem).appendingPathExtension(type.preferredFilenameExtension ?? "jpg")
      do {
        try data.write(to: file, options: .atomic)
      } catch {
        return nil
      }
    }
    return [
      "uri": file.absoluteString,
      "fileName": stem + "." + file.pathExtension,
      "mimeType": type.preferredMIMEType ?? "application/octet-stream",
      "type": isVideo ? "video" : "image"
    ]
  }
}
