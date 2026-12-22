import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { ArrowLeft, ArrowRight, Crop, RotateCw, Star, Trash2 } from "lucide-react";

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

interface PictureTileActionsProps {
  /** 1-based place in the list, for the screen-reader names. */
  position: number;
  isFirst: boolean;
  isLast: boolean;
  /** This picture is the main (catalog default) picture. */
  isMain: boolean;
  disabled?: boolean;
  onMove: (offset: -1 | 1) => void;
  /** Omitted where the main picture cannot be chosen from this form. */
  onSetMain?: () => void;
  /** Only for a new upload: the file can still be cropped on this computer. */
  onCrop?: () => void;
  /** Only for a new upload. */
  onTurn?: () => void;
  onRemove: () => void;
}

/**
 * The buttons under each picture on the Marking and Cover forms. They sit
 * inside the click-to-upload area, so their clicks and key presses must not
 * also open the file picker.
 */
export function PictureTileActions({
  position,
  isFirst,
  isLast,
  isMain,
  disabled,
  onMove,
  onSetMain,
  onCrop,
  onTurn,
  onRemove,
}: PictureTileActionsProps) {
  const suffix = `picture ${position}`;
  const keepInside = (event: MouseEvent | KeyboardEvent) => event.stopPropagation();
  return (
    <div className="flex flex-wrap gap-2" onClick={keepInside} onKeyDown={keepInside}>
      <PictureAction
        label="Move left"
        icon={<ArrowLeft />}
        suffix={suffix}
        disabled={disabled || isFirst}
        onClick={() => onMove(-1)}
      />
      <PictureAction
        label="Move right"
        icon={<ArrowRight />}
        suffix={suffix}
        disabled={disabled || isLast}
        onClick={() => onMove(1)}
      />
      {onSetMain && (
        <PictureAction
          label={isMain ? "Main picture" : "Use as main picture"}
          icon={<Star className={isMain ? "fill-current" : undefined} />}
          suffix={suffix}
          disabled={disabled || isMain}
          onClick={onSetMain}
        />
      )}
      {onCrop && (
        <PictureAction label="Crop" icon={<Crop />} suffix={suffix} disabled={disabled} onClick={onCrop} />
      )}
      {onTurn && (
        <PictureAction label="Turn" icon={<RotateCw />} suffix={suffix} disabled={disabled} onClick={onTurn} />
      )}
      <PictureAction
        label="Remove"
        icon={<Trash2 />}
        suffix={suffix}
        disabled={disabled}
        destructive
        onClick={onRemove}
      />
    </div>
  );
}
