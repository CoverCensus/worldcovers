import { applyTownEdit, townDroppedMessage } from "./townInput";

describe("applyTownEdit", () => {
  it("filters what is typed into an empty box and says what it left out", () => {
    expect(applyTownEdit("St", "St.")).toEqual({ value: "St", dropped: ["."] });
    expect(applyTownEdit("", "St. Louis, 2")).toEqual({ value: "St Louis ", dropped: [".", ",", "2"] });
  });

  it("keeps hyphens and apostrophes", () => {
    expect(applyTownEdit("", "Coeur d'Alene-on-Sea")).toEqual({ value: "Coeur d'Alene-on-Sea", dropped: [] });
  });

  it("leaves a stored name alone and filters only the new characters", () => {
    expect(applyTownEdit("St. Louis", "St. Louisx")).toEqual({ value: "St. Louisx", dropped: [] });
    expect(applyTownEdit("St. Louis", "St. Louis.")).toEqual({ value: "St. Louis", dropped: ["."] });
    expect(applyTownEdit("St. Louis", "St. Loui")).toEqual({ value: "St. Loui", dropped: [] });
    expect(applyTownEdit("St. Louis", "New St. Louis")).toEqual({ value: "New St. Louis", dropped: [] });
  });

  // Punctuation typed into the middle of a clean name is new text, so it goes.
  it("filters punctuation typed into the middle of a name", () => {
    expect(applyTownEdit("St Louis", "St. Louis")).toEqual({ value: "St Louis", dropped: ["."] });
  });

  it("filters a whole replacement, as picking a suggestion does", () => {
    expect(applyTownEdit("Ab", "St. Louis")).toEqual({ value: "St Louis", dropped: ["."] });
  });
});

describe("townDroppedMessage", () => {
  it("is empty when nothing was left out", () => {
    expect(townDroppedMessage([])).toBe("");
  });

  it("names each character and says what the box accepts", () => {
    expect(townDroppedMessage([".", "2"])).toBe(
      "Left out: period (.), 2. Town names here use only letters, spaces, hyphens and apostrophes.",
    );
  });

  // Wrapped in quotes, a dropped double quote read as three quote marks in a row.
  it("names a double quote in words", () => {
    expect(townDroppedMessage(['"'])).toMatch(/^Left out: double quote \("\)\. /);
  });
});
