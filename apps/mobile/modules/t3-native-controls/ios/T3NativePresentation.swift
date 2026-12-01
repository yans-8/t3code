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
  private var onFinish: (([[String: Any]], Int, String) -> Void)?

  init(
    limit: Int, allowsVideos: Bool, limitedAccess: Bool, speech: T3VoiceTranscriptionModule?,
    onFinish: @escaping ([[String: Any]], Int, String) -> Void,
    onUseSystemPicker: @escaping () -> Void
  ) {
    self.onFinish = onFinish
    let actions = T3DraftPhotoPickerActions()
    super.init(rootView: T3DraftPhotoPicker(
      limit: limit, allowsVideos: allowsVideos, limitedAccess: limitedAccess, speech: speech, actions: actions
    ))
    actions.finish = { [weak self] assets, failed, caption in
      guard let self else { return }
      dismiss(animated: true) { self.complete(assets, failed, caption) }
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
    complete([], 0, "")
  }

  private func complete(_ assets: [[String: Any]], _ failed: Int, _ caption: String) {
    let callback = onFinish
    onFinish = nil
    callback?(assets, failed, caption)
  }
}

@MainActor
final class T3DraftPhotoPickerActions {
  var finish: ([[String: Any]], Int, String) -> Void = { _, _, _ in }
  var useSystemPicker: () -> Void = {}
}

@MainActor
struct T3DraftPhotoPicker: View {
  let limit: Int
  let limitedAccess: Bool
  let actions: T3DraftPhotoPickerActions
  private let speech: T3VoiceTranscriptionModule?
  @State private var selected = [PHAsset]()
  @State private var preview: Preview?
  @State private var caption = ""
  @State private var dictatedText = ""
  @State private var dictationPhase = DictationPhase.idle
  @State private var dictationTask: Task<Void, Never>?
  @State private var dictationError: String?
  @Environment(\.scenePhase) private var scenePhase

  private enum DictationPhase {
    case idle, starting, recording, finishing
  }
  @State private var exporting = false
  private let media: PHFetchResult<PHAsset>
  @FocusState private var captionFocused: Bool

  struct Preview: Identifiable {
    let asset: PHAsset
    var id: String { asset.localIdentifier }
  }

  init(
    limit: Int, allowsVideos: Bool, limitedAccess: Bool,
    speech: T3VoiceTranscriptionModule?, actions: T3DraftPhotoPickerActions
  ) {
    self.speech = speech
    self.limit = limit
    self.limitedAccess = limitedAccess
    self.actions = actions
    let options = PHFetchOptions()
    options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
    let types: [Int] = allowsVideos
      ? [PHAssetMediaType.image.rawValue, PHAssetMediaType.video.rawValue]
      : [PHAssetMediaType.image.rawValue]
    options.predicate = NSPredicate(format: "mediaType IN %@", types)
    media = PHAsset.fetchAssets(with: options)
  }

  var body: some View {
    NavigationStack {
      Group {
        if let preview {
          previewBody(preview.asset)
        } else if media.count == 0 {
          ContentUnavailableView("No photos or videos", systemImage: "photo.on.rectangle")
        } else {
          ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 6)], spacing: 6) {
              ForEach(0..<media.count, id: \.self) { index in
                tile(media.object(at: index))
              }
            }
            .padding(10)
          }
          .scrollDismissesKeyboard(.interactively)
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
            Button("Cancel") { actions.finish([], 0, "") }.disabled(exporting)
          }
        }
        if limitedAccess {
          ToolbarItem(placement: .topBarTrailing) {
            Button("Browse all", systemImage: "photo.on.rectangle", action: actions.useSystemPicker)
              .disabled(exporting)
          }
        }
      }
      .safeAreaInset(edge: .bottom, spacing: 0) { footer }
    }
    .interactiveDismissDisabled(exporting)
    .onDisappear(perform: cancelDictation)
    .onChange(of: scenePhase) { _, phase in
      if phase == .background { cancelDictation() }
    }
  }

  private var footer: some View {
    VStack(alignment: .leading, spacing: 8) {
      if preview != nil || !selected.isEmpty || dictationPhase != .idle {
        HStack(spacing: 8) {
          TextField(
            "Message (optional)",
            text: Binding(
              get: { combinedCaption(dictatedText) },
              set: { caption = $0 }
            ),
            axis: .vertical
          )
          .focused($captionFocused)
          .lineLimit(1...3)
          .textFieldStyle(.roundedBorder)
          .disabled(exporting || dictationPhase != .idle)
          if #available(iOS 26, *), let speech, speech.supportsCaptionDictation {
            dictationButton(speech)
          }
        }
        if let dictationError {
          Text(dictationError).font(.footnote).foregroundStyle(.secondary)
        }
      }
      HStack {
        if exporting {
          ProgressView("Preparing attachments")
        } else if !selected.isEmpty {
          Text("\(selected.count) selected").foregroundStyle(.secondary)
        }
        Spacer()
        Button {
          let assets = selected.isEmpty ? preview.map { [$0.asset] } ?? [] : selected
          guard !assets.isEmpty else { return }
          captionFocused = false
          exporting = true
          Task {
            let exported = await T3DraftPhotoExport.run(assets)
            exporting = false
            actions.finish(exported.assets, exported.failed, caption)
          }
        } label: {
          if selected.isEmpty {
            Text("Add to draft")
          } else {
            Text("Add \(selected.count) to draft")
          }
        }
        .buttonStyle(.borderedProminent)
        .disabled(exporting || dictationPhase != .idle || (selected.isEmpty && preview == nil))
        .controlSize(.large)
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
    .background(.regularMaterial)
  }

  private func combinedCaption(_ transcript: String) -> String {
    guard !transcript.isEmpty else { return caption }
    let separator = caption.isEmpty || caption.last?.isWhitespace == true ? "" : " "
    return caption + separator + transcript
  }

  @available(iOS 26, *)
  private func dictationButton(_ speech: T3VoiceTranscriptionModule) -> some View {
    Button {
      if dictationPhase == .recording {
        finishDictation(speech)
      } else {
        startDictation(speech)
      }
    } label: {
      Group {
        if dictationPhase == .starting || dictationPhase == .finishing {
          ProgressView()
        } else {
          Image(systemName: dictationPhase == .recording ? "stop.fill" : "mic.fill")
        }
      }
      .frame(width: 44, height: 44)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .foregroundStyle(dictationPhase == .recording ? Color.red : Color.accentColor)
    .accessibilityLabel(dictationPhase == .recording ? "Stop dictation" : "Dictate message")
    .disabled(exporting || dictationPhase == .starting || dictationPhase == .finishing)
  }

  @available(iOS 26, *)
  private func startDictation(_ speech: T3VoiceTranscriptionModule) {
    captionFocused = false
    dictationError = nil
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
          onText: { text in
            if dictationPhase != .idle { dictatedText = text }
          },
          onError: { _, message in
            guard dictationPhase != .idle else { return }
            dictationError = message
            cancelDictation()
          }
        )
        try Task.checkCancellation()
        dictationPhase = .recording
      } catch {
        guard !Task.isCancelled else { return }
        dictationError = error.localizedDescription
        dictationPhase = .idle
      }
    }
  }

  @available(iOS 26, *)
  private func finishDictation(_ speech: T3VoiceTranscriptionModule) {
    dictationPhase = .finishing
    dictationTask = Task {
      do {
        let transcript = try await speech.finishCaptionDictation()
        try Task.checkCancellation()
        caption = combinedCaption(transcript.isEmpty ? dictatedText : transcript)
      } catch {
        guard !Task.isCancelled else { return }
        caption = combinedCaption(dictatedText)
        dictationError = error.localizedDescription
      }
      dictatedText = ""
      dictationPhase = .idle
    }
  }

  private func cancelDictation() {
    guard dictationPhase != .idle else { return }
    dictationTask?.cancel()
    caption = combinedCaption(dictatedText)
    dictatedText = ""
    dictationPhase = .idle
    if #available(iOS 26, *), let speech {
      Task { await speech.cancelCaptionDictation() }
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
