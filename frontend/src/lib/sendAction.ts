/** Which of a form's send buttons was pressed. */
export type SendAction = "draft" | "submit" | "approve";

/** Which button a send belongs to, from the two flags the forms pass around. */
export function sendActionFor(asDraft: boolean, approve: boolean): SendAction {
  if (asDraft) return "draft";
  return approve ? "approve" : "submit";
}

/**
 * What the pressed button says while its send is waiting (Trello T136). Save
 * as Draft used to turn the Submit button to "Submitting...".
 */
export const SEND_BUSY_LABEL: Readonly<Record<SendAction, string>> = {
  draft: "Saving draft...",
  submit: "Submitting...",
  approve: "Submitting and approving...",
};
