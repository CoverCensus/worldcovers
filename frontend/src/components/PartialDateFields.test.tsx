/**
 * @jest-environment jsdom
 */
// issues.md 107 — one month/day/year input shared by the cover form, the
// marking form and the Dates seen card. It emits a PartialDateInput and does
// nothing clever: digits only, two for the day, four for the year.
import { fireEvent, render, screen } from "@testing-library/react";
import { PartialDateFields } from "./PartialDateFields";

const EMPTY = { unknown: false, year: "", month: "", day: "" };

describe("PartialDateFields", () => {
  it("emits the typed day and year, digits only", () => {
    const onChange = jest.fn();
    render(<PartialDateFields idPrefix="d" value={EMPTY} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Year"), { target: { value: "18a51" } });
    expect(onChange).toHaveBeenLastCalledWith({ ...EMPTY, year: "1851" });
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "123" } });
    expect(onChange).toHaveBeenLastCalledWith({ ...EMPTY, day: "12" });
  });

  it("shows the current value and an error message", () => {
    render(
      <PartialDateFields
        idPrefix="d"
        value={{ unknown: false, year: "1851", month: "3", day: "" }}
        onChange={() => {}}
        error="Day must be between 1 and 31."
      />,
    );
    expect((screen.getByLabelText("Year") as HTMLInputElement).value).toBe("1851");
    expect(screen.getByText("Day must be between 1 and 31.")).toBeTruthy();
  });

  // A pasted "3/14/1852" used to leave "3141" in Year.
  it.each(["Day", "Year"])("fills all three boxes from a full date pasted into %s", (box) => {
    const onChange = jest.fn();
    render(<PartialDateFields idPrefix="d" value={EMPTY} onChange={onChange} />);
    const notCancelled = fireEvent.paste(screen.getByLabelText(box), {
      clipboardData: { getData: () => "3/14/1852" },
    });
    expect(onChange).toHaveBeenLastCalledWith({ unknown: false, year: "1852", month: "3", day: "14" });
    // The browser's own paste is stopped, or it would also type into the box.
    expect(notCancelled).toBe(false);
  });

  it("fills all three boxes from a full date pasted onto the Month list", () => {
    const onChange = jest.fn();
    render(<PartialDateFields idPrefix="d" value={EMPTY} onChange={onChange} />);
    fireEvent.paste(screen.getByLabelText("Month"), { clipboardData: { getData: () => "March 14, 1852" } });
    expect(onChange).toHaveBeenLastCalledWith({ unknown: false, year: "1852", month: "3", day: "14" });
  });

  it("says how it read a pasted date whose day could be the month", () => {
    render(<PartialDateFields idPrefix="d" value={EMPTY} onChange={() => {}} />);
    fireEvent.paste(screen.getByLabelText("Year"), { clipboardData: { getData: () => "3/4/1852" } });
    const note = screen.getByTestId("d-paste-note");
    expect(note.getAttribute("aria-live")).toBe("polite");
    expect(note.textContent).toMatch(/Read as March 4, 1852, month first/);
  });

  it("leaves a paste that is not a full date to the browser", () => {
    const onChange = jest.fn();
    render(<PartialDateFields idPrefix="d" value={EMPTY} onChange={onChange} />);
    const notCancelled = fireEvent.paste(screen.getByLabelText("Year"), {
      clipboardData: { getData: () => "1852" },
    });
    expect(notCancelled).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("names the three boxes as one group", () => {
    render(<PartialDateFields idPrefix="d" value={EMPTY} onChange={() => {}} groupLabel="Earliest recorded date" />);
    const group = screen.getByRole("group", { name: "Earliest recorded date" });
    expect(group.contains(screen.getByLabelText("Year"))).toBe(true);
  });

  // Two dates on one form: each takes its name from its own visible label.
  it("takes the group name from a visible label", () => {
    render(
      <>
        <span id="erd-label">Earliest (ERD)</span>
        <PartialDateFields idPrefix="erd" value={EMPTY} onChange={() => {}} labelledBy="erd-label" />
        <span id="lrd-label">Latest (LRD)</span>
        <PartialDateFields idPrefix="lrd" value={EMPTY} onChange={() => {}} labelledBy="lrd-label" />
      </>,
    );
    expect(screen.getByRole("group", { name: "Earliest (ERD)" }).querySelector("#erd-year")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Latest (LRD)" }).querySelector("#lrd-year")).toBeTruthy();
  });

  it("hides the Date unknown box unless asked for it", () => {
    const { rerender } = render(<PartialDateFields idPrefix="d" value={EMPTY} onChange={() => {}} />);
    expect(screen.queryByLabelText("Date unknown")).toBeNull();
    rerender(<PartialDateFields idPrefix="d" value={EMPTY} onChange={() => {}} showUnknown />);
    expect(screen.getByLabelText("Date unknown")).toBeTruthy();
  });
});
