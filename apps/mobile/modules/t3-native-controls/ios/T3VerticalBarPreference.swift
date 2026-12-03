import ObjectiveC
import UIKit

/// The folded iPhone Duo uses horizontal top and bottom bars instead of the vertical bar, so its
/// narrow screen keeps the column the vertical bar reserves. The unfolded screen keeps the default.
enum T3VerticalBarPreference {
  private static var installed = false

  static func install() {
    #if canImport(UIKit, _version: 9127.0.85) && !os(tvOS) && !os(visionOS)
    guard !installed else { return }
    installed = true
    if #available(iOS 27.1, *) {
      let selector = #selector(getter: UIViewController.preferredVerticalBarBehavior)
      guard let method = class_getInstanceMethod(UIViewController.self, selector) else { return }
      typealias Getter = @convention(c) (UIViewController, Selector) -> Int
      let original = unsafeBitCast(method_getImplementation(method), to: Getter.self)
      let replacement: @convention(block) (UIViewController) -> Int = { controller in
        if controller.traitCollection.horizontalSizeClass == .compact {
          return UIVerticalBarBehavior.disabled.rawValue
        }
        return original(controller, selector)
      }
      method_setImplementation(method, imp_implementationWithBlock(replacement))
    }
    #endif
  }

  /// Folding changes the width class; ask UIKit to resolve the bar configuration again.
  static func widthClassChanged(in window: UIWindow?) {
    #if canImport(UIKit, _version: 9127.0.85) && !os(tvOS) && !os(visionOS)
    if #available(iOS 27.1, *) {
      var controller = window?.rootViewController
      while let current = controller {
        current.setNeedsUpdateOfVerticalBarConfiguration()
        controller = current.presentedViewController
      }
    }
    #endif
  }
}
