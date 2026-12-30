import { sanitizeMmInput } from "./dimensionsMm";

describe("sanitizeMmInput", () => {
  it("keeps digits and one decimal point", () => {
    expect(sanitizeMmInput("34.5")).toBe("34.5");
    expect(sanitizeMmInput("34.")).toBe("34.");
    expect(sanitizeMmInput("3a4.5.6mm")).toBe("34.56");
    expect(sanitizeMmInput("")).toBe("");
  });
});
