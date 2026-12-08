import { ArrowLeft, ArrowRight, Crop, ImagePlus, RotateCw, Star, Trash2, Type } from "lucide-react";

import { PictureAction } from "@/components/PictureTileActions";
import type { ImageActionState } from "@/lib/imageActionState";

/**
 * The per-thumbnail action cluster on the marking detail screen: reorder, set
 * default, crop, rotate, create a cover from the image, delete.
 *
 * "Move to cover" became "Create cover from this image" on 2026-09-21. It
 * used to require a cover to already exist, so on a marking with none it was
 * hidden -- the dead end an editor hit and lost a record to. Creating the
 * destination is now the action, so it never needs a gate.
 *
 * "Move to another marking" was removed on 2026-09-21: Ian asked twice, the
 * second time unhedged -- editors did not understand what "move" meant.
 *
 * Lifted out of RecordDetail.tsx for issues.md 166. Two reasons, both load
 * bearing:
 *
 * 1. The controls used to disappear entirely when an image had no catalog id,
 *    with nothing on screen saying why. They now render disabled with a stated
 *    reason, which is the fix.
 * 2. As inline JSX inside a ~2,000 line page this was untestable. As a
 *    presentational component with no Radix primitives it can be rendered
 *    directly in jsdom.
 *
 * The frontend gates here are a UX convenience. The backend enforces the real
 * rule independently -- IsEditorOrAdminWrite on the Image viewset.
 */
export function ThumbnailImageActions({
  state,
  canReorder,
  isFirst,
  isLast,
  isDefault,
  reordering,
  deleting,
  onMoveBy,
  onSetDefault,
  onCrop,
  onRotate,
  onEditCaption,
  onCreateCoverFromImage,
  onDelete,
  suffix,
}: {
  state: ImageActionState;
  canReorder: boolean;
  isFirst: boolean;
  isLast: boolean;
  isDefault: boolean;
  reordering: boolean;
  deleting: boolean;
  onMoveBy: (offset: -1 | 1) => void;
  onSetDefault: () => void;
  onCrop: () => void;
  onRotate: () => void;
  /** Optional: edit the saved caption (Trello T87). */
  onEditCaption?: () => void;
  onCreateCoverFromImage: () => void;
  onDelete: () => void;
  /**
   * Said after each button's name by screen readers ("Crop, picture 2"), so the
   * buttons under different thumbnails have different names.
   */
  suffix?: string;
}) {
  // A visitor without editor rights sees nothing at all. A disabled control
  // still advertises a capability, which is misleading rather than helpful.
  if (!state.showControls) return null;

  // Every action needs a saved image to act on, so one reason disables them
  // all. Reorder is included: reordering an image that is not in the catalog
  // has nothing to persist.
  const blocked = state.disabledReason != null;

  // Card C17: every action has its name on screen and a 44 px target. Two
  // columns keep the cluster under its thumbnail instead of one long row.
  // Up to 18rem wide, but never wider than the space it has (320 px screens,
  // zoom), so the buttons wrap their text instead of running off the card.
  return (
    <div className="flex w-full min-w-0 max-w-72 flex-col items-stretch gap-1">
      <div className="grid grid-cols-2 gap-1">
        {canReorder && (
          <>
            <PictureAction
              suffix={suffix}
              label="Move left"
              icon={<ArrowLeft />}
              disabled={reordering || blocked || isFirst}
              onClick={() => onMoveBy(-1)}
            />
            <PictureAction
              suffix={suffix}
              label="Move right"
              icon={<ArrowRight />}
              disabled={reordering || blocked || isLast}
              onClick={() => onMoveBy(1)}
            />
            <PictureAction
              suffix={suffix}
              label={isDefault ? "Main picture" : "Use as main picture"}
              icon={<Star className={isDefault ? "fill-amber-500 text-amber-600" : undefined} />}
              disabled={reordering || blocked || isDefault}
              onClick={onSetDefault}
            />
          </>
        )}
        <PictureAction suffix={suffix} label="Crop" icon={<Crop />} disabled={reordering || blocked} onClick={onCrop} />
        <PictureAction suffix={suffix} label="Turn" icon={<RotateCw />} disabled={reordering || blocked} onClick={onRotate} />
        {onEditCaption && (
          <PictureAction
              suffix={suffix}
            label="Edit caption"
            icon={<Type />}
            disabled={reordering || blocked}
            onClick={onEditCaption}
          />
        )}
        <PictureAction
              suffix={suffix}
          label="Create cover"
          icon={<ImagePlus />}
          disabled={reordering || blocked}
          onClick={onCreateCoverFromImage}
        />
        <PictureAction
              suffix={suffix}
          label="Delete"
          icon={<Trash2 />}
          destructive
          disabled={reordering || blocked || deleting}
          onClick={onDelete}
        />
      </div>
      {state.disabledReason && (
        // Rendered as text, not only as a `title` tooltip. A tooltip on a
        // disabled button is unreliable to reach and invisible to anyone not
        // hovering -- which is the failure mode issues.md 166 is about.
        <p className="text-center text-sm leading-snug text-muted-foreground">
          {state.disabledReason}
        </p>
      )}
    </div>
  );
}

export default ThumbnailImageActions;
