/** The folded Duo's floating tab rail, shared by the rail and the controls that sit beside it. */
export const DUO_TAB_RAIL_WIDTH = 56;
/** Centers the rail under iOS's compose button in the vertical bar. */
export const DUO_TAB_RAIL_EDGE_INSET = 20;
/** Space a control beside the rail leaves before the rail's column. */
const DUO_TAB_RAIL_GAP = 10;
/** How far from the window's rail edge a control beside the rail must stop. */
export const DUO_TAB_RAIL_CLEARANCE =
  DUO_TAB_RAIL_EDGE_INSET + DUO_TAB_RAIL_WIDTH + DUO_TAB_RAIL_GAP;

/**
 * Where the rail's bottom edge sits: level with UIKit's floating bottom bar, as the composer's
 * pill is (`useComposerBottomInset`), so both end on the same line.
 */
export function duoTabRailBottom(bottomBarInset: number | undefined, safeAreaBottom: number) {
  return bottomBarInset !== undefined && bottomBarInset > 0 ? bottomBarInset : safeAreaBottom + 8;
}
