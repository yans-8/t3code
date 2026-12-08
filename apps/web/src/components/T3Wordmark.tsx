/* oxlint-disable shadcn/no-raw-colors -- the fixed colors of the personal logo are artwork, not theme colors. */
import type { SVGProps } from "react";

// The compact, background-free version of T3 Yan's overlapping navy and amber app icon.
export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
      <rect
        x="6"
        y="4"
        width="59"
        height="92"
        rx="19"
        fill="#343b62"
        stroke="#a4a8b7"
        strokeWidth="0.6"
      />
      <rect
        x="36"
        y="15"
        width="58"
        height="80"
        rx="19"
        fill="#ffbc60"
        fillOpacity="0.94"
        stroke="#ffe3b3"
        strokeWidth="0.6"
      />
    </svg>
  );
}
