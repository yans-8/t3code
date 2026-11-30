import ExpoModulesCore
import UIKit

final class T3StickyCodeHeaderView: ExpoView {
  private weak var scrollView: UIScrollView?
  private var scrollObservation: NSKeyValueObservation?

  override func didMoveToWindow() {
    super.didMoveToWindow()
    var ancestor = window != nil ? superview : nil
    while let view = ancestor, !(view is UIScrollView) {
      ancestor = view.superview
    }
    scrollView = ancestor as? UIScrollView
    scrollObservation = scrollView?.observe(\.contentOffset) { [weak self] _, _ in
      MainActor.assumeIsolated { self?.updatePosition() }
    }
    updatePosition()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    updatePosition()
  }

  private func updatePosition() {
    guard let block = superview, let scrollView else {
      transform = .identity
      return
    }
    let topInset = max(scrollView.adjustedContentInset.top, scrollView.verticalScrollIndicatorInsets.top)
    let visibleTop = scrollView.bounds.minY + topInset
    let blockTop = block.convert(block.bounds, to: scrollView).minY
    let offset = min(max(visibleTop - blockTop, 0), max(block.bounds.height - bounds.height, 0))
    let position = CGAffineTransform(translationX: 0, y: offset)
    if position != transform { transform = position }
  }
}
