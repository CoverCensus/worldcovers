import { cva } from "class-variance-authority";

// States (T133):
// - Focus: no ring classes here. The one focus ring for the whole site is the unlayered
//   :focus-visible rule in src/index.css (a real outline, so it survives Windows High Contrast).
// - Pressed: every variant darkens and shrinks slightly while held down. The base rule in
//   index.css does this for a real <button>; the active: classes repeat it for a Button drawn as
//   a link (<Button asChild><Link>). --press-scale becomes 1 under "reduce motion". The filled
//   variants also step their colour one notch past hover.
// - Disabled: aria-disabled is styled like disabled, for a button that must stay focusable
//   while it cannot act (a button that disables itself under the keyboard loses focus).
export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors active:scale-[var(--press-scale)] active:brightness-95 disabled:pointer-events-none disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:active:scale-100 aria-disabled:active:brightness-100 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90 active:bg-destructive/80",
        outline: "border border-input bg-background hover:bg-accent hover:text-accent-foreground active:bg-accent",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80 active:bg-secondary/70",
        ghost: "hover:bg-accent hover:text-accent-foreground active:bg-accent",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 rounded-md px-3",
        lg: "h-11 rounded-md px-8",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);
