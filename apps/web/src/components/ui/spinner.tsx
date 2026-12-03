import { useGT } from "gt-react";
import { cva, type VariantProps } from "class-variance-authority";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import { cn } from "~/lib/utils";

// No default size: inside a Button the parent's svg rule sizes the glyph.
const spinnerVariants = cva("motion-safe:visible-animate-spin", {
  variants: {
    size: {
      xs: "size-3",
      sm: "size-3.5",
      md: "size-4",
      lg: "size-5",
    },
    tone: {
      current: "",
      muted: "text-muted-foreground",
    },
  },
  defaultVariants: { tone: "current" },
});

// A faint full ring with a bright quarter arc sweeping round it, so it reads as motion
// even when paused offscreen or under reduced motion.
function Spinner({
  className,
  size,
  tone,
  ...props
}: Omit<React.ComponentPropsWithoutRef<"svg">, "ref"> & VariantProps<typeof spinnerVariants>) {
  const gt = useGT();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      aria-label={gt("Loading")}
      ref={observeVisibleAnimation}
      className={cn(spinnerVariants({ size, tone }), className)}
      role="status"
      data-slot="spinner"
      {...props}
    >
      <circle cx="12" cy="12" r="9" opacity={0.22} />
      <path d="M12 3a9 9 0 0 1 9 9" />
    </svg>
  );
}

export { Spinner };
