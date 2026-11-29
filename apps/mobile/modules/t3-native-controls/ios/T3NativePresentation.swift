import ExpoModulesCore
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

final class T3AttachmentGallery: UIViewController, PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
  private let picker: PHPickerViewController
  private let filesLabel: String?
  private var onFinish: (([PHPickerResult], Bool) -> Void)?

  init(limit: Int, allowsVideos: Bool, filesLabel: String?, onFinish: @escaping ([PHPickerResult], Bool) -> Void) {
    var configuration = PHPickerConfiguration(photoLibrary: .shared())
    configuration.filter = allowsVideos ? .any(of: [.images, .videos]) : .images
    configuration.selectionLimit = limit
    configuration.selection = .ordered
    configuration.preferredAssetRepresentationMode = .current
    picker = PHPickerViewController(configuration: configuration)
    self.filesLabel = filesLabel
    self.onFinish = onFinish
    super.init(nibName: nil, bundle: nil)
    modalPresentationStyle = .pageSheet
    sheetPresentationController?.detents = [.medium(), .large()]
    sheetPresentationController?.prefersGrabberVisible = true
    presentationController?.delegate = self
    picker.delegate = self
  }

  required init?(coder: NSCoder) { nil }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    addChild(picker)
    let gallery = picker.view!
    gallery.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(gallery)
    picker.didMove(toParent: self)
    let bottom = view.safeAreaLayoutGuide.bottomAnchor
    let galleryBottom: NSLayoutYAxisAnchor
    if let filesLabel {
      var appearance = UIButton.Configuration.tinted()
      appearance.title = filesLabel
      appearance.image = UIImage(systemName: "folder")
      appearance.imagePadding = 8
      let files = UIButton(configuration: appearance, primaryAction: UIAction { [weak self] _ in
        self?.finish([], chooseFiles: true)
      })
      files.translatesAutoresizingMaskIntoConstraints = false
      view.addSubview(files)
      NSLayoutConstraint.activate([
        files.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
        files.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
        files.bottomAnchor.constraint(equalTo: bottom, constant: -8),
        files.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
      ])
      galleryBottom = files.topAnchor
    } else {
      galleryBottom = bottom
    }
    NSLayoutConstraint.activate([
      gallery.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      gallery.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      gallery.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      gallery.bottomAnchor.constraint(equalTo: galleryBottom),
    ])
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    finish(results)
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    complete([], false)
  }

  private func finish(_ results: [PHPickerResult], chooseFiles: Bool = false) {
    dismiss(animated: true) { self.complete(results, chooseFiles) }
  }

  private func complete(_ results: [PHPickerResult], _ chooseFiles: Bool) {
    let callback = onFinish
    onFinish = nil
    callback?(results, chooseFiles)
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
