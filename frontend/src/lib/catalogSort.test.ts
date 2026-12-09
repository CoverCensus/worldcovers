import {
  catalogSortChoices,
  customSortLabel,
  isDefaultSort,
  orderingParamForSort,
  parseSortParam,
} from "./catalogSort";

const choices = catalogSortChoices("State");

it("offers each order once, and every choice survives a trip through the address", () => {
  expect(new Set(choices.map((choice) => choice.key)).size).toBe(choices.length);
  expect(new Set(choices.map((choice) => choice.label)).size).toBe(choices.length);
  for (const choice of choices) {
    expect(parseSortParam(choice.key)).toEqual(choice.sort);
  }
});

it("lists the default order first and leads every other choice with the field it names", () => {
  expect(isDefaultSort(choices[0].sort)).toBe(true);
  expect(choices.slice(1).some((choice) => isDefaultSort(choice.sort))).toBe(false);
  const latest = choices.find((choice) => choice.label === "Latest seen, newest first");
  expect(orderingParamForSort(latest?.sort ?? [])).toBe(
    "-latest_seen,primary_region_name,post_office__name,earliest_seen,id",
  );
});

it("describes an order the menu does not offer, including no order at all", () => {
  expect(customSortLabel(parseSortParam("color_asc,town_desc"), "County")).toBe(
    "Custom order (Color A to Z; then Town Z to A)",
  );
  expect(customSortLabel(parseSortParam("none"), "State")).toBe("Custom order (record number)");
});

it("reads an address with no usable term as the default order, and keeps what it can read of a mixed one", () => {
  expect(isDefaultSort(parseSortParam("evil"))).toBe(true);
  expect(isDefaultSort(parseSortParam("price_asc, ,town_sideways"))).toBe(true);
  expect(parseSortParam("evil,town_desc")).toEqual([{ field: "town", dir: "desc" }]);
  // Only the explicit word means no order.
  expect(parseSortParam("none")).toEqual([]);
});
