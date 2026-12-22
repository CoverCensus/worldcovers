/**
 * @jest-environment jsdom
 */
import { useState } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { BulkReviewBar, CONFIRM_THRESHOLD } from "./BulkReviewBar";
import {
  bulkReviewSubmissions,
  listAllMatchingSubmissionIds,
  listSubmissionIds,
  listSubmissions,
} from "@/services/submissions";

jest.mock("@/services/submissions", () => ({
  __esModule: true,
  bulkReviewSubmissions: jest.fn(),
  listAllMatchingSubmissionIds: jest.fn(),
  listSubmissionIds: jest.fn(),
  listSubmissions: jest.fn(),
}));

const mockBulk = bulkReviewSubmissions as jest.Mock;
const mockIds = listSubmissionIds as jest.Mock;
const mockPagedIds = listAllMatchingSubmissionIds as jest.Mock;
const mockList = listSubmissions as jest.Mock;

/**
 * What "Select all matching" hears back: the id reply, and the count the list
 * endpoint reports at that moment (asked for alongside it).
 */
function matchSetReplies(ids: number[], listCount = ids.length) {
  mockIds.mockResolvedValue({ ids, count: ids.length });
  mockList.mockResolvedValue({ items: [], count: listCount, next: null });
}

// Issue #101. The two behaviours here that are easy to regress into something
// that looks fine and is wrong:
//
//   * "select all matching" must ask the SERVER, not extrapolate from the page
//     on screen. Deriving it client-side is #109's defect wearing a new hat,
//     and here it would approve rows the editor never saw.
//   * a large batch must be confirmed deliberately, because approval mints
//     permanent catalog codes and cannot be undone.

function setup(overrides = {}) {
  const onSelectionChange = jest.fn();
  const onCompleted = jest.fn();
  const props = {
    filters: { mode: "editor" as const, source: "vphc" as const },
    selectedIds: [1, 2, 3],
    onSelectionChange,
    matchCount: 2443,
    onCompleted,
    ...overrides,
  };
  const view = render(<BulkReviewBar {...props} />);
  const rerender = (next = {}) => view.rerender(<BulkReviewBar {...props} {...next} />);
  return { onSelectionChange, onCompleted, rerender };
}

// The shape the service returns; a run that was not stopped leaves the last two empty.
const result = (succeeded: number[], failed: { id: number; reason: string }[] = []) => ({
  succeeded,
  failed,
  interrupted: [] as number[],
  notSent: [] as number[],
});

async function confirmApprove(count: number) {
  await userEvent.click(screen.getByRole("button", { name: "Approve" }));
  await userEvent.click(screen.getByRole("button", { name: `Approve ${count}` }));
}

beforeEach(() => {
  mockBulk.mockReset();
  mockIds.mockReset();
  mockPagedIds.mockReset();
  mockList.mockReset();
  mockBulk.mockResolvedValue(result([1, 2, 3]));
});

it("renders nothing until something is selected", () => {
  const { container } = render(
    <BulkReviewBar
      filters={{ mode: "editor" }}
      selectedIds={[]}
      onSelectionChange={jest.fn()}
      matchCount={10}
      onCompleted={jest.fn()}
    />,
  );

  expect(container.innerHTML).toBe("");
});

it("offers the full match set, distinct from the page selection", () => {
  setup();

  expect(screen.getByText("3 selected")).not.toBeNull();
  expect(
    screen.getByRole("button", { name: /select all 2443 matching/i }),
  ).not.toBeNull();
});

it("asks the server for the ids rather than deriving them", async () => {
  const ids = Array.from({ length: 2443 }, (_, i) => i + 1);
  matchSetReplies(ids);
  const { onSelectionChange } = setup();

  await userEvent.click(
    screen.getByRole("button", { name: /select all 2443 matching/i }),
  );

  await waitFor(() => expect(mockIds).toHaveBeenCalled());
  expect(mockIds).toHaveBeenCalledWith({ mode: "editor", source: "vphc" }, expect.anything());
  expect(onSelectionChange).toHaveBeenCalledWith(ids);
  // The reply agrees with the list (2443 ids, and the list counts 2443 when
  // asked at the same moment), so the slow page-by-page read is not needed.
  expect(mockList).toHaveBeenCalledWith(
    { mode: "editor", source: "vphc", pageSize: 1 },
    expect.anything(),
  );
  expect(mockPagedIds).not.toHaveBeenCalled();
});

// Card T132 follow-up. The backend's /ids/ does not apply the review-queue
// rules, so it can name rows the queue does not show: another state's rows
// under a State filter, or a draft. A reply that disagrees with the list on
// screen is not used; the ids are read from the list endpoint instead.
it.each([
  ["has more ids than the list counts", { ids: [1, 2, 3, 99], visibleIds: [1, 2] }],
  ["is missing a row that is on screen", { ids: [7, 8, 9], visibleIds: [1, 2] }],
  // The count on screen (3) is old: the list now holds 2 rows, and the id
  // reply is 3 long only because it includes a row from outside the queue.
  ["matches only the out-of-date count on screen", { ids: [1, 2, 99], listCount: 2 }],
])(
  "reads the ids from the list when the id reply %s",
  async (_case, { ids, visibleIds, listCount = 3 }: { ids: number[]; visibleIds?: number[]; listCount?: number }) => {
    matchSetReplies(ids, listCount);
    mockPagedIds.mockResolvedValue({ ids: [1, 2] });
    const { onSelectionChange } = setup({ selectedIds: [1], matchCount: 3, visibleIds });

    await userEvent.click(screen.getByRole("button", { name: /select all 3 matching/i }));

    await waitFor(() => expect(onSelectionChange).toHaveBeenCalledWith([1, 2]));
    expect(mockPagedIds).toHaveBeenCalledWith({ mode: "editor", source: "vphc" }, expect.anything());
    expect(onSelectionChange).not.toHaveBeenCalledWith(ids);
  },
);

it("reads the ids from the list when the id request fails", async () => {
  mockIds.mockRejectedValue(new Error("boom"));
  mockList.mockResolvedValue({ items: [], count: 3, next: null });
  mockPagedIds.mockResolvedValue({ ids: [1, 2, 3] });
  const { onSelectionChange } = setup({ selectedIds: [1], matchCount: 3 });

  await userEvent.click(screen.getByRole("button", { name: /select all 3 matching/i }));

  await waitFor(() => expect(onSelectionChange).toHaveBeenCalledWith([1, 2, 3]));
  expect(screen.queryByText(/nothing was changed/i)).toBeNull();
});

it("selects nothing and says so when the list cannot be read either", async () => {
  mockIds.mockRejectedValue(new Error("boom"));
  mockList.mockRejectedValue(new Error("boom"));
  mockPagedIds.mockRejectedValue(new Error("boom"));
  const { onSelectionChange } = setup({ selectedIds: [1], matchCount: 3 });

  await userEvent.click(screen.getByRole("button", { name: /select all 3 matching/i }));

  expect(await screen.findByText(/nothing was changed/i)).not.toBeNull();
  // Only the clearing call the bar makes when it mounts.
  expect(onSelectionChange.mock.calls.every(([sent]) => sent.length === 0)).toBe(true);
  expect(mockBulk).not.toHaveBeenCalled();

  // Trello T136: the failure is an alert that offers to try again, and trying again reads the list again.
  const alert = screen.getByRole("alert");
  mockPagedIds.mockResolvedValue({ ids: [1, 2, 3] });
  await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(onSelectionChange).toHaveBeenLastCalledWith([1, 2, 3]));
  expect(screen.queryByText(/nothing was changed/i)).toBeNull();
});

it("does not claim the whole match set just because the counts are equal", () => {
  setup({ selectedIds: [1, 2, 3], matchCount: 3 });

  expect(screen.getByText("3 selected")).not.toBeNull();
  expect(screen.queryByText(/all 3 matching rows selected/i)).toBeNull();
});

// Card T132, finding B1: below the threshold a single click used to run the
// batch. Every run now asks first, with Cancel as the resting choice.
it("asks before a small batch and sends nothing on Cancel", async () => {
  setup();

  await userEvent.click(screen.getByRole("button", { name: "Approve" }));

  const dialog = screen.getByRole("alertdialog", { name: "Approve 3 submissions?" });
  expect(dialog.textContent).toMatch(/cannot be undone/i);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  expect(mockBulk).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(mockBulk).not.toHaveBeenCalled();
});

it("runs a small batch once it is confirmed", async () => {
  setup();

  await confirmApprove(3);

  await waitFor(() => expect(mockBulk).toHaveBeenCalled());
  expect(mockBulk).toHaveBeenCalledWith("approve", [1, 2, 3], expect.anything());
});

// jsdom draws no colour, so this reads the class list. The shade itself, and that it is the
// single Approve's, is held by src/themeGuards.test.ts.
it("draws both Approve buttons green and leaves the Reject confirm red", async () => {
  setup();
  const classes = (name: string) => screen.getByRole("button", { name }).className.split(/\s+/);

  expect(classes("Approve")).toContain("bg-green-700");
  expect(classes("Approve")).not.toContain("bg-primary");
  await userEvent.click(screen.getByRole("button", { name: "Approve" }));
  expect(classes("Approve 3")).toEqual(expect.arrayContaining(["bg-green-700", "hover:bg-green-800", "active:bg-green-900"]));
  expect(classes("Approve 3")).not.toContain("bg-primary");
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

  await userEvent.click(screen.getByRole("button", { name: "Reject" }));
  expect(classes("Reject 3")).toContain("bg-destructive");
  expect(classes("Reject 3").some((name) => name.includes("green"))).toBe(false);
});

it("requires a typed confirmation above the threshold", async () => {
  const big = Array.from({ length: CONFIRM_THRESHOLD }, (_, i) => i + 1);
  setup({ selectedIds: big, matchCount: CONFIRM_THRESHOLD });

  await userEvent.click(screen.getByRole("button", { name: "Approve" }));

  // Nothing has run yet -- the point of the gate.
  expect(mockBulk).not.toHaveBeenCalled();
  expect(
    screen.getByText(new RegExp(`Approve ${CONFIRM_THRESHOLD} submissions`, "i")),
  ).not.toBeNull();

  const confirmButton = screen.getByRole("button", {
    name: `Approve ${CONFIRM_THRESHOLD}`,
  });
  expect((confirmButton as HTMLButtonElement).disabled).toBe(true);

  const typed = screen.getByLabelText(`Type ${CONFIRM_THRESHOLD} to confirm`);
  await userEvent.type(typed, String(CONFIRM_THRESHOLD + 1));
  expect((confirmButton as HTMLButtonElement).disabled).toBe(true);

  await userEvent.clear(typed);
  await userEvent.type(typed, String(CONFIRM_THRESHOLD));
  expect((confirmButton as HTMLButtonElement).disabled).toBe(false);
  await userEvent.click(confirmButton);

  await waitFor(() => expect(mockBulk).toHaveBeenCalled());
  expect(mockBulk).toHaveBeenCalledWith("approve", big, expect.anything());
});

it("lists failures individually and can retry only those", async () => {
  mockBulk.mockResolvedValueOnce(
    result([1], [
      { id: 2, reason: "not pending" },
      { id: 3, reason: "no permission" },
    ]),
  );
  setup();

  await confirmApprove(3);

  await screen.findByText(/1 approved, 2 failed/i);
  // Listed, not counted: a bare "2 failed" is unactionable across 2,443 rows.
  expect(screen.getByText(/not pending/)).not.toBeNull();
  expect(screen.getByText(/no permission/)).not.toBeNull();

  mockBulk.mockResolvedValueOnce(result([2, 3]));
  await userEvent.click(screen.getByRole("button", { name: /retry 2 failed/i }));

  await waitFor(() => expect(mockBulk).toHaveBeenCalledTimes(2));
  expect(mockBulk).toHaveBeenLastCalledWith("approve", [2, 3], expect.anything());
});

it("reports completion so the queue can refetch", async () => {
  const { onCompleted } = setup();

  await confirmApprove(3);

  await waitFor(() => expect(onCompleted).toHaveBeenCalled());
});

// Card T132, finding B2. The parent owns the ticked rows (as Dashboard does),
// so an untick after "Select all matching" must reach the request.
function Harness({ matchCount = 5 }: { matchCount?: number }) {
  // Starts empty, like the queue: the bar clears the selection when it mounts.
  const [ids, setIds] = useState<number[]>([]);
  return (
    <>
      <BulkReviewBar
        filters={{ mode: "editor" }}
        selectedIds={ids}
        onSelectionChange={setIds}
        matchCount={matchCount}
        onCompleted={jest.fn()}
      />
      <button type="button" onClick={() => setIds((prev) => [...prev, 1])}>
        tick row 1
      </button>
      <button type="button" onClick={() => setIds((prev) => prev.filter((id) => id !== 2))}>
        untick row 2
      </button>
    </>
  );
}

it("leaves an unticked row out after select all matching", async () => {
  matchSetReplies([1, 2, 3, 4, 5]);
  render(<Harness />);

  await userEvent.click(screen.getByRole("button", { name: "tick row 1" }));
  await userEvent.click(screen.getByRole("button", { name: /select all 5 matching/i }));
  await screen.findByText("5 selected");
  expect(screen.getByText("All 5 matching rows selected")).not.toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "untick row 2" }));

  expect(screen.getByText("4 selected")).not.toBeNull();
  // The bar stops claiming the whole match set and offers it again.
  expect(screen.queryByText(/all 5 matching rows selected/i)).toBeNull();
  await confirmApprove(4);
  await waitFor(() => expect(mockBulk).toHaveBeenCalled());
  expect(mockBulk).toHaveBeenCalledWith("approve", [1, 3, 4, 5], expect.anything());
});

// The count on screen can be out of date. The verified rows are selected and
// the bar gives their number; it does not call them "all 5".
it("selects the list's rows without claiming all N when the screen's count is old", async () => {
  matchSetReplies([1, 2, 3, 4, 99], 4);
  mockPagedIds.mockResolvedValue({ ids: [1, 2, 3, 4] });
  render(<Harness />);

  await userEvent.click(screen.getByRole("button", { name: "tick row 1" }));
  await userEvent.click(screen.getByRole("button", { name: /select all 5 matching/i }));

  await screen.findByText("4 selected");
  expect(screen.queryByText(/matching rows selected/i)).toBeNull();
});

// Finding B3: the selection outlives a page change, so say what is out of sight.
it("says how many selected rows are on other pages, in the bar and in the dialog", async () => {
  setup({ selectedIds: [1, 2, 3], visibleIds: [1, 2] });

  expect(screen.getByText("3 selected, 1 of them on another page")).not.toBeNull();

  await userEvent.click(screen.getByRole("button", { name: "Approve" }));

  expect(screen.getByRole("alertdialog").textContent).toMatch(
    /1 of these 3 rows is on another page and is not on screen/i,
  );
});

// Finding B4: the single review screen requires a comment to reject; so does this.
it("needs a comment before a bulk reject and sends it", async () => {
  setup();

  await userEvent.click(screen.getByRole("button", { name: "Reject" }));
  await userEvent.click(screen.getByRole("button", { name: "Reject 3" }));

  const field = screen.getByLabelText("Comment (required)");
  expect(screen.getByText("A comment is required to reject.")).not.toBeNull();
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(field);
  expect(mockBulk).not.toHaveBeenCalled();

  await userEvent.type(field, " Duplicate of an existing entry ");
  await userEvent.click(screen.getByRole("button", { name: "Reject 3" }));

  await waitFor(() => expect(mockBulk).toHaveBeenCalled());
  expect(mockBulk).toHaveBeenCalledWith(
    "reject",
    [1, 2, 3],
    expect.objectContaining({ reviewNotes: "Duplicate of an existing entry" }),
  );
});

it("re-sends the confirmed comment when failed rejects are retried", async () => {
  mockBulk.mockResolvedValueOnce(result([1, 3], [{ id: 2, reason: "Gateway timeout" }]));
  setup();

  await userEvent.click(screen.getByRole("button", { name: "Reject" }));
  await userEvent.type(screen.getByLabelText("Comment (required)"), "dup");
  await userEvent.click(screen.getByRole("button", { name: "Reject 3" }));
  await userEvent.click(await screen.findByRole("button", { name: /retry 1 failed/i }));

  await waitFor(() => expect(mockBulk).toHaveBeenCalledTimes(2));
  expect(mockBulk).toHaveBeenLastCalledWith(
    "reject",
    [2],
    expect.objectContaining({ reviewNotes: "dup" }),
  );
});

// Review fix: a reply that arrives after the filters changed belongs to a match
// set that is no longer on screen. Applying it would select rows unseen.
it("drops a select-all reply that arrives after the filters changed", async () => {
  let reply: (value: { ids: number[]; count: number }) => void = () => {};
  mockIds.mockReturnValue(new Promise((resolve) => (reply = resolve)));
  mockList.mockResolvedValue({ items: [], count: 3, next: null });
  const { onSelectionChange, rerender } = setup();

  await userEvent.click(screen.getByRole("button", { name: /select all 2443 matching/i }));

  // While the list loads the link says so and nothing can be approved.
  expect(screen.getByRole("button", { name: /loading all 2443 matching/i })).not.toBeNull();
  expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);

  rerender({ filters: { mode: "editor" as const, source: "vphc" as const, q: "farm" } });
  await act(async () => reply({ ids: [7, 8, 9], count: 3 }));

  expect(onSelectionChange).not.toHaveBeenCalledWith([7, 8, 9]);
  expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(false);
});

// Review fix: Stop used to report the cut-off slice as failures and offer to
// retry them, and said nothing about rows never sent.
it("says what a stopped run left unsettled and offers no retry for it", async () => {
  mockBulk.mockResolvedValueOnce({ succeeded: [1], failed: [], interrupted: [2], notSent: [3] });
  setup();

  await confirmApprove(3);

  await screen.findByText("1 approved, 2 not confirmed");
  expect(screen.getByText(/1 row was not sent and is unchanged/i)).not.toBeNull();
  expect(screen.getByText(/1 row was being sent when you stopped and may or may not have been approved/i)).not.toBeNull();
  expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
});

it("sends one batch when the confirm button is pressed twice at once", async () => {
  mockBulk.mockReturnValue(new Promise(() => {}));
  setup();

  await userEvent.click(screen.getByRole("button", { name: "Approve" }));
  const confirmButton = screen.getByRole("button", { name: "Approve 3" });
  // Both clicks land before React has redrawn, as a double click can.
  act(() => {
    confirmButton.click();
    confirmButton.click();
  });

  expect(mockBulk).toHaveBeenCalledTimes(1);
});

it("hands the bar back with a message if a run throws", async () => {
  mockBulk.mockRejectedValueOnce(new Error("boom"));
  const { onCompleted } = setup();

  await confirmApprove(3);

  expect(await screen.findByText(/stopped unexpectedly/i)).not.toBeNull();
  expect(onCompleted).toHaveBeenCalled();
  // Usable again: the next confirm starts a run.
  await confirmApprove(3);
  await waitFor(() => expect(mockBulk).toHaveBeenCalledTimes(2));
});
