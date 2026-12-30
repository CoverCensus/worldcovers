import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Labelled 44 px targets: WCAG 2.2 2.5.8 sets 24 px as the floor, and the
 * project's standard asks 44 px for primary controls (card C17).
 */
export const PICTURE_ACTION_BUTTON_CLASS =
  "h-auto min-h-11 min-w-11 whitespace-normal px-3 py-2 text-left leading-tight";

interface PictureActionProps {
  label: string;
  icon: ReactNode;
  /** Said after the label by screen readers, to tell tiles apart ("picture 2"). */
  suffix?: string;
  onClick: () => void;
  disabled?: boolean;
  destructive?: boolean;
}

/**
 * One picture action with its name on screen. The accessible name starts with
 * the visible text (WCAG 2.5.3), so "click Remove" works for speech input.
 */
export function PictureAction({ label, icon, suffix, onClick, disabled, destructive }: PictureActionProps) {
  return (
    <Button
      type="button"
      variant="outline"
      className={cn(
        PICTURE_ACTION_BUTTON_CLASS,
        destructive && "border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive",
      )}
      disabled={disabled}
      onClick={onClick}
    >
      <span aria-hidden="true">{icon}</span>
      {label}
      {suffix ? <span className="sr-only">, {suffix}</span> : null}
    </Button>
  );
}
