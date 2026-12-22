/**
 * "Add a picture" from a Marking that has none (Trello T145): the wording and
 * the address of the picture-only form, and the few listing values its request
 * restates. The form itself is the Marking edit form (pages/Contribute.tsx)
 * showing fewer fields. Its request is still a Marking edit, reviewed as one,
 * but it names only what the server makes every edit restate and leaves every
 * other field out: approval merges, so a field the edit never mentions keeps
 * its stored value (backend common/submission_apply.py, _apply_marking_edit).
 */

const ADD_PARAM = "add";
const ADD_PICTURE_VALUE = "picture";

/** The Marking edit form, opened in its picture-only mode. */
export function addPictureHref(markingId: number | string): string {
  return `/edit/${markingId}?mode=suggestion&${ADD_PARAM}=${ADD_PICTURE_VALUE}`;
}

/** True when the address asks for the picture-only mode. */
export function isAddPictureRequest(searchParams: URLSearchParams): boolean {
  return searchParams.get(ADD_PARAM) === ADD_PICTURE_VALUE;
}

/**
 * What an approved Marking edit always restates, as the listing holds it
 * (state, town, inscription text and the manuscript flag are read by
 * _apply_marking_edit with _required_str / _coerce_required_bool; the type is
 * checked by the approval dispatch), and the listing's catalog code.
 */
export interface RestatedListingValues {
  state: string;
  town: string;
  type: string;
  inscription_txt: string;
  is_manuscript: boolean;
  /** "" when the listing has none. An editor's send must carry it: see Contribute.tsx. */
  code: string;
}

const MARKING_TYPES = ["TOWNMARK", "RATEMARK", "AUXMARK"];

const storedText = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

/**
 * Reads those values from a Marking as the API returned it, unchanged. When
 * one is absent the request cannot be "the listing as it stands plus a
 * picture", so `values` is null and `missing` names what is absent, in words.
 */
export function readRestatedListingValues(
  listing: Record<string, unknown> | null,
  regionLabel: string,
): { values: RestatedListingValues | null; missing: string[] } {
  const record = listing ?? {};
  const state = storedText(record.state);
  const town = storedText(record.town);
  const inscription = storedText(record.inscription_txt);
  // Approval accepts the type only in exactly these spellings.
  const type = MARKING_TYPES.includes(String(record.type)) ? String(record.type) : null;
  const manuscript = typeof record.is_manuscript === "boolean" ? record.is_manuscript : null;
  const missing = [
    type === null ? "Marking Type" : null,
    state === null ? regionLabel : null,
    town === null ? "Town/City" : null,
    inscription === null ? "the text on the marking" : null,
    manuscript === null ? "Manuscript (yes or no)" : null,
  ].filter((name): name is string => name !== null);
  if (state === null || town === null || inscription === null || type === null || manuscript === null) {
    return { values: null, missing };
  }
  return {
    values: {
      state, town, type, inscription_txt: inscription, is_manuscript: manuscript,
      code: typeof record.code === "string" ? record.code.trim() : "",
    },
    missing,
  };
}

/**
 * Router state key set when the picture-only form sends a person to their own
 * open draft for the Marking, so the draft's page can say why it opened.
 */
export const ADD_PICTURE_OPENED_DRAFT_KEY = "addPictureOpenedDraft";

/** Why the whole form is shown although the picture-only form was asked for. */
export type AddPictureFallbackReason =
  /** The person chose "Edit the whole listing instead". */
  | "chosen"
  /** The Marking has a picture already (an old link). */
  | "has-picture"
  /** The Marking lacks a value the server makes every edit restate (or, for an editor, a catalog code). */
  | "needs-field"
  /** The person's own pending or returned submission for the Marking would be replaced. */
  | "waiting-change"
  /** That check failed, or could not see all of the person's waiting submissions. */
  | "check-failed"
  /** A send failed on a field the short form does not show. */
  | "send-problem";

export interface AddPictureFallback {
  reason: AddPictureFallbackReason;
  /** For "needs-field": the names of what is missing. */
  detail?: string;
}

const WHERE_THE_PICTURE_GOES = "under Add Marking Images";

const FALLBACK_SENTENCES: Record<AddPictureFallbackReason, string> = {
  chosen: `This is the whole form for this listing. A picture you already chose is still here, ${WHERE_THE_PICTURE_GOES}.`,
  "has-picture": `This listing already has a picture, so the whole form is shown. Add another one ${WHERE_THE_PICTURE_GOES}.`,
  "needs-field":
    "This listing is missing something every submission needs, so the whole form is shown. Fill it in, add the picture, then submit.",
  "waiting-change":
    "You already have a change waiting for this listing, and a new submission would replace it, so the whole form is shown.",
  "check-failed":
    "We could not check whether you already have a change waiting for this listing, so the whole form is shown. If you have one, a new submission replaces it.",
  "send-problem": `The submission was not sent, because something else on this listing needs attention first, so the whole form is shown. The picture you chose is still here, ${WHERE_THE_PICTURE_GOES}.`,
};

/** The sentence shown at the top of the whole form, saying why it is there. */
export function addPictureFallbackSentence(fallback: AddPictureFallback): string {
  const sentence = FALLBACK_SENTENCES[fallback.reason];
  return fallback.detail ? `${sentence} What is missing: ${fallback.detail}` : sentence;
}

export const ADD_PICTURE_COPY = {
  /** The button on a Marking that has no picture. */
  action: "Add a picture",
  noPictureYet: "This listing has no picture yet.",
  heading: (place: string) => (place ? `Add a picture to ${place}` : "Add a picture"),
  intro:
    "Choose a scan or photo that shows this marking, then submit it. An editor reviews it before it is published. Only the picture and your note are sent: the submission asks for no other change to the listing.",
  listingHeading: "The listing this picture is for",
  pictureLabel: "Picture of the marking",
  pictureRequired: "Choose at least one picture to send",
  wholeFormQuestion: "Not the right listing, or something else to correct?",
  wholeFormAction: "Edit the whole listing instead",
  submit: "Submit picture for review",
  openWaitingChange: "Open your waiting change and add the picture there",
  openedDraft: `You already have a draft for this listing, so it is open here. Add the picture ${WHERE_THE_PICTURE_GOES}, then submit.`,
  leaveWarning: "The picture and note on this form have not been sent and will be lost.",
} as const;
