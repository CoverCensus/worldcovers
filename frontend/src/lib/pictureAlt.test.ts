import { pictureAlt } from "./pictureAlt";

describe("pictureAlt", () => {
  it("says what the picture is of, where, and which one of how many", () => {
    expect(pictureAlt({ what: "Townmark", place: "BENTON, Alabama", index: 0, total: 3 })).toBe(
      "Townmark of BENTON, Alabama, picture 1 of 3",
    );
  });

  it("leaves out the count for a single picture and the place when it is unknown", () => {
    expect(pictureAlt({ what: "Cover", place: "  ", index: 0, total: 1 })).toBe("Cover");
    expect(pictureAlt({ what: "", index: 0, total: 1 })).toBe("Picture");
  });

  it("marks a tracing and adds the caption when asked to", () => {
    expect(
      pictureAlt({ what: "Townmark", place: "MOBILE, Alabama", index: 1, total: 2, isTracing: true, caption: " Reverse of the cover " }),
    ).toBe("Townmark of MOBILE, Alabama, tracing, picture 2 of 2. Reverse of the cover");
  });
});
