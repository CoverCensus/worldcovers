import { parsePastedDate } from "./pastedDate";

describe("parsePastedDate", () => {
  it.each([
    ["3/14/1852", { year: "1852", month: "3", day: "14", ambiguous: false }],
    ["03-14-1852", { year: "1852", month: "3", day: "14", ambiguous: false }],
    ["14 Mar 1852", { year: "1852", month: "3", day: "14", ambiguous: false }],
    ["14th March 1852", { year: "1852", month: "3", day: "14", ambiguous: false }],
    ["1852-03-14", { year: "1852", month: "3", day: "14", ambiguous: false }],
    ["March 14, 1852", { year: "1852", month: "3", day: "14", ambiguous: false }],
    ["  Sept. 5 1861 ", { year: "1861", month: "9", day: "5", ambiguous: false }],
  ])("reads %s as a full date", (text, expected) => {
    expect(parsePastedDate(text)).toEqual(expected);
  });

  it("reads an all-number date month first, and says when the day could be the month", () => {
    expect(parsePastedDate("3/4/1852")).toEqual({ year: "1852", month: "3", day: "4", ambiguous: true });
    expect(parsePastedDate("4/4/1852")).toEqual({ year: "1852", month: "4", day: "4", ambiguous: false });
  });

  it("takes the day first when the first number cannot be a month", () => {
    expect(parsePastedDate("14/3/1852")).toEqual({ year: "1852", month: "3", day: "14", ambiguous: false });
  });

  it.each(["1852", "3/14", "3/14/52", "Mar 1852", "30 Feb 1852", "13/13/1852", "hello", "", "3141"])(
    "leaves %p alone: it is not a full date",
    (text) => {
      expect(parsePastedDate(text)).toBeNull();
    },
  );

  it("knows a leap day", () => {
    expect(parsePastedDate("29 Feb 1852")?.day).toBe("29");
    expect(parsePastedDate("29 Feb 1853")).toBeNull();
  });
});
