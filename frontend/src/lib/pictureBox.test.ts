import { reservedPictureBox } from "./pictureBox";

describe("reservedPictureBox", () => {
  it("reserves a box capped by the column, the picture's own size and the height limit", () => {
    expect(reservedPictureBox(2294, 1165)).toEqual({
      width: 2294,
      height: 1165,
      cssWidth: "min(100%, 2294px, calc(min(70vh, 640px) * 2294 / 1165))",
    });
  });

  it.each([
    ["never recorded", 0, 0],
    ["the 1 by 1 upload fallback", 1, 1],
    ["one side missing", 800, 0],
    ["absent", undefined, null],
    ["not a number", Number.NaN, 600],
  ])("returns null when the stored size is %s", (_label, width, height) => {
    expect(reservedPictureBox(width, height)).toBeNull();
  });
});
