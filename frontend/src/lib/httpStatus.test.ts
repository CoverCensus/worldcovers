import { httpStatusOf } from "./httpStatus";

it("reads the status from the shared client's error and from a raw axios error", () => {
  expect(httpStatusOf(Object.assign(new Error("Not found."), { status: 404 }))).toBe(404);
  expect(httpStatusOf({ response: { status: 500 } })).toBe(500);
});

it("is undefined when the request got no answer", () => {
  expect(httpStatusOf(new Error("Network Error"))).toBeUndefined();
  expect(httpStatusOf(null)).toBeUndefined();
});
