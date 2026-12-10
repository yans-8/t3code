import ExpoModulesCore
import UIKit

private final class WorkspaceTabBar: UITabBar {
  var onContentLayout: ((CGRect) -> Void)?
  /** The visible tab buttons in item order, after each layout. */
  var onButtonsLayout: (([UIView]) -> Void)?

  override func layoutSubviews() {
    super.layoutSubviews()
    // iOS 26.6 doesn't copy item identifiers onto its tab buttons; the bar holds no other controls.
    let identified = tabButtons(in: self) { $0.accessibilityIdentifier?.hasPrefix("workspace-tab-") == true }
    let candidates = identified.isEmpty ? tabButtons(in: self) { _ in true } : identified
    // Pressing a tab adds a magnified copy of the row for the glass lens, without identifiers.
    // Sizing compose from it leaves compose enlarged until the bar lays out again.
    // The copy is many points larger; the tolerance only absorbs conversion rounding.
    let buttons = candidates.filter {
      let size = convert($0.bounds, from: $0).size
      return abs(size.width - $0.bounds.width) < 1 && abs(size.height - $0.bounds.height) < 1
    }
    let row = buttons.reduce(CGRect.null) { $0.union(convert($1.bounds, from: $1)) }
    if !row.isNull { onContentLayout?(row) }
    // A row bar orders by x and the Duo's vertical rail by y; sorting by both covers each.
    onButtonsLayout?(buttons.sorted {
      let a = convert($0.bounds, from: $0)
      let b = convert($1.bounds, from: $1)
      return a.minY == b.minY ? a.minX < b.minX : a.minY < b.minY
    })
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    invalidateIntrinsicContentSize()
  }

  private func tabButtons(in view: UIView, matching match: (UIView) -> Bool) -> [UIView] {
    view.subviews.filter { !$0.isHidden }.flatMap { subview in
      if subview is UIControl, match(subview) { return [subview] }
      return tabButtons(in: subview, matching: match)
    }
  }
}

final class T3SidebarTabBarView: ExpoView, UITabBarDelegate, UIContextMenuInteractionDelegate {
  let onSelectionChange = EventDispatcher()
  let onSettingsMenuAction = EventDispatcher()
  private let tabFeedback = UISelectionFeedbackGenerator()
  private lazy var settingsMenuInteraction = UIContextMenuInteraction(delegate: self)
  private weak var settingsButton: UIView?
  let onCompose = EventDispatcher()
  let onComposeMenuAction = EventDispatcher()
  private let tabBar = WorkspaceTabBar()
  private let composeButton = UIButton(type: .system)
  private let composeFeedback = UIImpactFeedbackGenerator(style: .light)
  private lazy var tabBarTrailing = tabBar.trailingAnchor.constraint(equalTo: trailingAnchor)
  private var itemsByTab: [String: UITabBarItem] = [:]
  private var lastTabRowFrame: CGRect = .null
  var tabs = ["threads", "pullRequests", "issues", "usage", "settings"] {
    didSet { if tabs != oldValue { updateItems() } }
  }
  var selectedTab = "threads" { didSet { updateSelection() } }
  /** Badge text by tab, such as the Needs you count; a tab missing from it shows no badge. */
  var badges: [String: String] = [:] { didSet { if badges != oldValue { updateBadges() } } }
  var selectedColor: UIColor = .systemBlue { didSet { tabBar.tintColor = selectedColor } }
  var compact = false {
    didSet {
      tabBarTrailing.constant = showsCompose ? (compact ? -72 : -74) : 0
      tabBar.setNeedsLayout()
    }
  }
  var showsCompose = false {
    didSet {
      composeButton.isHidden = !showsCompose
      tabBarTrailing.constant = showsCompose ? (compact ? -72 : -74) : 0
      setNeedsLayout()
      // JS moves this view's edge by the same amount, so the bar keeps its frame and won't lay
      // itself out; compose is placed only from that layout.
      tabBar.setNeedsLayout()
    }
  }
  var composeMenu = "" { didSet { updateComposeMenu() } }
  /** JSON menu shown on a long press of the Settings tab; empty shows none. */
  var settingsMenu = ""
  var composeLabel = "" {
    didSet { composeButton.accessibilityLabel = composeLabel.isEmpty ? "New chat" : composeLabel }
  }
  var appearance = "light" {
    didSet { overrideUserInterfaceStyle = appearance == "dark" ? .dark : .light }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    tabBar.itemPositioning = .fill
    // iPad's regular bar uses a compressed inline row even with fill positioning.
    // This floating sidebar control needs the same full-size items as a phone bar.
    if #available(iOS 17.0, *) {
      tabBar.traitOverrides.horizontalSizeClass = .compact
    }
    tabBar.delegate = self
    tabBar.translatesAutoresizingMaskIntoConstraints = false
    addSubview(tabBar)
    NSLayoutConstraint.activate([
      tabBar.leadingAnchor.constraint(equalTo: leadingAnchor),
      tabBarTrailing,
      tabBar.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
    // UIKit's floating row changes with window geometry. Follow its laid-out items
    // instead of estimating their position from a second set of safe-area updates.
    tabBar.onContentLayout = { [weak self] frame in
      self?.lastTabRowFrame = frame
      self?.layoutCompose(alongside: frame)
    }
    tabBar.onButtonsLayout = { [weak self] buttons in self?.attachSettingsMenu(buttons) }
    composeButton.accessibilityLabel = "New chat"
    composeButton.addAction(UIAction { [weak self] _ in
      if T3AppHaptics.enabled { self?.composeFeedback.impactOccurred() }
      self?.onCompose()
    }, for: .touchUpInside)
    composeButton.isHidden = true
    addSubview(composeButton)
    configureCompose()
    prepareItems()
    updateItems()
  }

  private func menuElements(
    _ entries: [[String: Any]],
    dispatch: EventDispatcher? = nil
  ) -> [UIMenuElement] {
    let dispatch = dispatch ?? onComposeMenuAction
    return entries.compactMap { entry -> UIMenuElement? in
      guard let id = entry["id"] as? String, let title = entry["title"] as? String else { return nil }
      let image = (entry["image"] as? String).flatMap { UIImage(systemName: $0) }
      if let children = entry["subactions"] as? [[String: Any]], !children.isEmpty {
        return UIMenu(title: title, image: image, options: entry["displayInline"] as? Bool == true ? .displayInline : [], children: menuElements(children, dispatch: dispatch))
      }
      let disabled = (entry["attributes"] as? [String: Any])?["disabled"] as? Bool == true
      let action = UIAction(title: title, image: image, attributes: disabled ? .disabled : []) { _ in
        dispatch(["id": id])
      }
      if entry["state"] as? String == "on" { action.state = .on }
      if #available(iOS 15.0, *) { action.subtitle = entry["subtitle"] as? String }
      return action
    }
  }

  private func updateComposeMenu() {
    guard let data = composeMenu.data(using: .utf8),
          let entries = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]],
          !entries.isEmpty else {
      composeButton.menu = nil
      return
    }
    composeButton.menu = UIMenu(children: menuElements(entries))
    composeButton.showsMenuAsPrimaryAction = false
  }

  private func configureCompose() {
    var configuration: UIButton.Configuration
    if #available(iOS 26.0, *) {
      configuration = .glass()
    } else {
      configuration = .gray()
    }
    configuration.cornerStyle = .capsule
    configuration.baseForegroundColor = .label
    configuration.image = tabIcon(UIImage(systemName: "square.and.pencil"))
    composeButton.configuration = configuration
  }

  private func prepareItems() {
    let iconBundle = Bundle(for: Self.self).url(forResource: "T3NativeControlIcons", withExtension: "bundle").flatMap(Bundle.init(url:))
    let pullRequestIcon = UIImage(named: "pull-request", in: iconBundle, compatibleWith: nil)?.withRenderingMode(.alwaysTemplate)
    let labels = [
      "threads": "Threads", "pullRequests": "PRs", "issues": "Issues", "workflows": "Workflows",
      "usage": "Usage", "settings": "Settings",
      "needsYou": "Needs you", "session": "Session",
    ]
    let issueIcon = UIImage(named: "issue", in: iconBundle, compatibleWith: nil)?.withRenderingMode(.alwaysTemplate)
    let symbols = [
      "threads": "text.bubble", "workflows": "point.3.connected.trianglepath.dotted",
      "usage": "chart.bar.xaxis", "settings": "gearshape",
      "needsYou": "tray", "session": "square.split.2x1",
    ]
    let selectedSymbols = [
      "threads": "text.bubble.fill",
      "needsYou": "tray.fill",
      "session": "square.split.2x1.fill",
      "settings": "gearshape.fill",
    ]
    for (tab, label) in labels {
      let icon = tab == "pullRequests" ? pullRequestIcon : tab == "issues" ? issueIcon : UIImage(systemName: symbols[tab] ?? "circle")
      let item = UITabBarItem(title: nil, image: tabIcon(icon), tag: 0)
      item.accessibilityLabel = label
      item.accessibilityIdentifier = "workspace-tab-\(tab)"
      if let selectedSymbol = selectedSymbols[tab] {
        item.selectedImage = tabIcon(UIImage(systemName: selectedSymbol))
      }
      itemsByTab[tab] = item
    }
  }

  private func updateItems() {
    tabBar.items = tabs.enumerated().compactMap { index, tab in
      guard let item = itemsByTab[tab] else { return nil }
      item.tag = index
      return item
    }
    updateBadges()
    updateSelection()
  }

  private func updateBadges() {
    for (tab, item) in itemsByTab {
      let badge = badges[tab]
      if item.badgeValue != badge { item.badgeValue = badge }
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if !lastTabRowFrame.isNull {
      layoutCompose(alongside: lastTabRowFrame)
    }
  }

  private func layoutCompose(alongside frame: CGRect) {
    guard showsCompose, frame.height > 0, bounds.width > 0 else { return }
    let row = convert(frame, from: tabBar)
    let gap: CGFloat = compact ? 10 : 12
    let idealSize = row.height + 8
    let availableWidth = max(0, bounds.width - row.maxX - gap)
    let size = min(idealSize, max(44, availableWidth))
    let x = min(row.maxX + gap, max(0, bounds.width - size))
    composeButton.frame = CGRect(x: x, y: row.midY - size / 2, width: size, height: size)
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    if showsCompose, let target = composeButton.hitTest(convert(point, to: composeButton), with: event) {
      return target
    }
    return tabBar.hitTest(convert(point, to: tabBar), with: event)
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    updateSelection()
  }

  // Give symbols and bitmap assets the same image box; UIKit otherwise scales symbols independently.
  private func tabIcon(_ image: UIImage?) -> UIImage? {
    guard let image else { return nil }
    let canvas = CGSize(width: 28, height: 28)
    let scale = min(24 / image.size.width, 24 / image.size.height)
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    return UIGraphicsImageRenderer(size: canvas).image { _ in
      image.draw(in: CGRect(x: (canvas.width - size.width) / 2, y: (canvas.height - size.height) / 2, width: size.width, height: size.height))
    }.withRenderingMode(.alwaysTemplate)
  }

  private func attachSettingsMenu(_ buttons: [UIView]) {
    let index = tabs.firstIndex(of: "settings")
    let target = index.flatMap { buttons.indices.contains($0) ? buttons[$0] : nil }
    guard target !== settingsButton else { return }
    settingsButton?.removeInteraction(settingsMenuInteraction)
    settingsButton = target
    target?.addInteraction(settingsMenuInteraction)
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard let data = settingsMenu.data(using: .utf8),
      let entries = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]],
      !entries.isEmpty
    else { return nil }
    let children = menuElements(entries, dispatch: onSettingsMenuAction)
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { _ in
      UIMenu(children: children)
    }
  }

  private func updateSelection() {
    guard let item = itemsByTab[selectedTab], tabBar.items?.contains(item) == true else { return }
    guard tabBar.selectedItem !== item else { return }
    tabBar.selectedItem = item
  }

  // Every tab press clicks, including the tab that is already selected.
  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
    if T3AppHaptics.enabled { tabFeedback.selectionChanged() }
    guard tabs.indices.contains(item.tag) else { return }
    onSelectionChange(["tab": tabs[item.tag]])
  }
}
