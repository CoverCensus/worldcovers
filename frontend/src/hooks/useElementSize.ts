import { useLayoutEffect, useState } from "react";

const UNMEASURED = { width: 0, height: 0 };

/**
 * The element's content size in CSS pixels, kept current on resize; zero while
 * there is no element (and always in jsdom, which lays nothing out).
 *
 * Takes the element itself, not a ref object. Hold it in state and attach it
 * with a callback ref, so this runs when the element appears:
 *
 *   const [stage, setStage] = useState<HTMLDivElement | null>(null);
 *   const size = useElementSize(stage);
 *   ...
 *   <div ref={setStage} />
 *
 * Do NOT go back to (ref, active). A ref object cannot say when its element
 * mounts, and dialog content is portalled: it mounts one pass AFTER the
 * dialog opens. An effect keyed on "open" therefore ran while ref.current was
 * still null and never ran again, so the size stayed zero. The crop dialog
 * then drew a whole-cover scan at natural size with its right side clipped
 * and out of reach (woco.dev, 2026-12-21). It only worked where the image
 * URL happened to arrive a render later than "open".
 */
export function useElementSize(element: HTMLElement | null) {
  const [size, setSize] = useState(UNMEASURED);

  useLayoutEffect(() => {
    if (!element) {
      // A closed dialog must not hand its old width to the next image.
      setSize(UNMEASURED);
      return;
    }
    const measure = () =>
      setSize((previous) =>
        previous.width === element.clientWidth && previous.height === element.clientHeight
          ? previous
          : { width: element.clientWidth, height: element.clientHeight },
      );
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  return size;
}
