import { useRef, useState } from "react";
import { pictureAlt } from "@/lib/pictureAlt";
import type { ZoomImage } from "./ImageZoomDialog";

/** What a gallery slide must say about itself for the zoom view and its words. */
export interface ZoomableSlide {
  imageUrl: string | null;
  isTracing: boolean;
  description?: string;
}

interface Picture extends ZoomImage {
  /** Index of the gallery slide this picture sits on. */
  slide: number;
  /** The words for the picture on the page, where its caption is shown beside it. */
  pageAlt: string;
}

/**
 * The zoom view's state for one gallery (Trello T135), shared by the Marking page and the
 * cover gallery card.
 *
 * One list, the slides that have a file, feeds both the "picture N of M" in each picture's
 * words and the zoom view's own count, so the two cannot disagree. Stepping inside the zoom
 * view moves the page's gallery with it; closing puts focus on the Enlarge button of the
 * picture now showing, without scrolling (the button that opened the view may have been
 * scrolled out of the carousel's window, and focusing it there would pull the window askew).
 */
export function usePictureZoom<Slide extends ZoomableSlide>(
  slides: ReadonlyArray<Slide>,
  words: (slide: Slide) => { what: string; place?: string | null },
  showSlide: (slide: number) => void,
) {
  const [index, setIndex] = useState<number | null>(null);
  const lastSlide = useRef<number | null>(null);
  const enlargeButtons = useRef(new Map<number, HTMLButtonElement>());

  const withFile = slides.flatMap((slide, at) => (slide.imageUrl ? [{ slide, at, src: slide.imageUrl }] : []));
  const pictures: Picture[] = withFile.map(({ slide, at, src }, n) => {
    const base = { ...words(slide), index: n, total: withFile.length, isTracing: slide.isTracing };
    return {
      slide: at,
      src,
      pageAlt: pictureAlt(base),
      // The zoom view shows no caption of its own, so there the caption joins the words.
      alt: pictureAlt({ ...base, caption: slide.description }),
    };
  });

  const open = (slide: number) => {
    const at = pictures.findIndex((picture) => picture.slide === slide);
    if (at < 0) return;
    lastSlide.current = slide;
    setIndex(at);
  };

  return {
    /** The words for the picture on this slide, or null when the slide has no file. */
    altFor: (slide: number) => pictures.find((picture) => picture.slide === slide)?.pageAlt ?? null,
    /** "picture 2 of 3" for the slide's Enlarge button, or "" when it is the only picture. */
    countFor: (slide: number) => {
      const at = pictures.findIndex((picture) => picture.slide === slide);
      return at >= 0 && pictures.length > 1 ? `picture ${at + 1} of ${pictures.length}` : "";
    },
    open,
    /** Ref callback for the slide's Enlarge button: where focus goes when the view closes. */
    enlargeButtonRef: (slide: number) => (element: HTMLButtonElement | null) => {
      if (element) enlargeButtons.current.set(slide, element);
      else enlargeButtons.current.delete(slide);
    },
    dialogProps: {
      images: pictures,
      index,
      onIndexChange: (next: number) => {
        setIndex(next);
        const slide = pictures[next]?.slide;
        if (slide == null) return;
        lastSlide.current = slide;
        showSlide(slide);
      },
      onClose: () => setIndex(null),
      onCloseAutoFocus: (event: Event) => {
        const button = lastSlide.current != null ? enlargeButtons.current.get(lastSlide.current) : undefined;
        if (!button?.isConnected) return;
        event.preventDefault();
        button.focus({ preventScroll: true });
      },
    },
  };
}
