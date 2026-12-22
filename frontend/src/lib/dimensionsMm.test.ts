import { sanitizeMmInput } from "./dimensionsMm";

describe("sanitizeMmInput", () => {
  it("keeps digits and one decimal point", () => {
    expect(sanitizeMmInput("34.5")).toBe("34.5");
    expect(sanitizeMmInput("34.")).toBe("34.");
    expect(sanitizeMmInput("3a4.5.6mm")).toBe("34.56");
    expect(sanitizeMmInput("")).toBe("");
  });

  // The comma used to be dropped, which turned 34,5 into 345.
  it("reads one comma as a decimal point, whatever follows it", () => {
    expect(sanitizeMmInput("34,5")).toBe("34.5");
    expect(sanitizeMmInput("34,")).toBe("34.");
    expect(sanitizeMmInput(" 28,5 mm")).toBe("28.5");
    // Typed and pasted agree: never a thousands mark, so never 1000 times too large.
    expect(sanitizeMmInput("34,500")).toBe("34.50");
    expect(sanitizeMmInput("1,234")).toBe("1.23");
    expect(sanitizeMmInput("34\uFF0C5")).toBe("34.5");
  });

  it.each(["1.234,5", "1,234.5", "1,234,567", "34.5,"])("refuses %p instead of guessing", (text) => {
    expect(sanitizeMmInput(text)).toBeNull();
  });
});
