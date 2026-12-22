import { MAX_IMAGE_SIZE_MB, refusedImagesMessage, sortPickedImageFiles } from "./pickedImageFiles";

function fileOf(name: string, type: string, sizeMb = 0): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: sizeMb * 1024 * 1024 });
  return file;
}

describe("sortPickedImageFiles", () => {
  it("accepts PNG and JPG up to the size limit and names what it refuses", () => {
    const sorted = sortPickedImageFiles([
      fileOf("front.JPG", "IMAGE/JPEG", MAX_IMAGE_SIZE_MB),
      fileOf("letter.pdf", "application/pdf"),
      fileOf("no-type", ""),
      fileOf("huge.png", "image/png", MAX_IMAGE_SIZE_MB + 1),
    ]);
    expect(sorted.accepted.map((f) => f.name)).toEqual(["front.JPG"]);
    expect(sorted.wrongType).toEqual(["letter.pdf", "no-type"]);
    expect(sorted.tooLarge).toEqual(["huge.png"]);
  });
});

describe("refusedImagesMessage", () => {
  it("is null when nothing was refused", () => {
    expect(refusedImagesMessage({ wrongType: [], tooLarge: [] })).toBeNull();
  });

  it("gives each reason once and names the files", () => {
    expect(refusedImagesMessage({ wrongType: ["letter.pdf"], tooLarge: ["huge.png"] })).toBe(
      "Not added, because only PNG or JPG pictures can be used: letter.pdf. " +
      `Not added, because a picture can be at most ${MAX_IMAGE_SIZE_MB}MB: huge.png.`,
    );
  });

  it("stops listing names after five", () => {
    const names = ["a", "b", "c", "d", "e", "f", "g"];
    expect(refusedImagesMessage({ wrongType: names, tooLarge: [] })).toContain("a, b, c, d, e and 2 more.");
  });
});
