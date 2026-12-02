import {
  formatRateNumber,
  formatRateValue,
  rateValueLabel,
  rateValueValidationError,
} from "./rateDisplay";
import { rateValueHelp } from "@/labels/guidelines";
import type { RateUnit } from "@/services/site";

const BPMC_PENCE: RateUnit = {
  name: "pence",
  singular: "penny",
  symbol: "d",
  position: "suffix",
  space: false,
};

const PREFIX_SPACED: RateUnit = {
  name: "shillings",
  singular: "shilling",
  symbol: "s",
  position: "prefix",
  space: true,
};

describe("formatRateValue", () => {
  it("formats stored cent amounts with the default APMC cent symbol", () => {
    expect(formatRateValue("3.00")).toBe("3\u00a2");
    expect(formatRateValue("3")).toBe("3\u00a2");
  });

  it("preserves fractional amounts", () => {
    expect(formatRateValue("3.50")).toBe("3.5\u00a2");
    expect(formatRateValue("3.55")).toBe("3.55\u00a2");
    expect(formatRateValue("0.50", BPMC_PENCE)).toBe("0.5d");
  });

  it("formats suffix, prefix, and spaced RateUnit primitives", () => {
    expect(formatRateValue("2.00", BPMC_PENCE)).toBe("2d");
    expect(formatRateValue("4", BPMC_PENCE)).toBe("4d");
    expect(formatRateValue("1.50", PREFIX_SPACED)).toBe("s 1.5");
  });

  it("derives unit-aware form labels, validation errors, and help copy", () => {
    expect(rateValueLabel(BPMC_PENCE)).toBe("Rate Value (pence)");
    expect(rateValueValidationError(BPMC_PENCE)).toBe("Rate Value must be pence, like 3 or 3.5");
    expect(rateValueHelp(BPMC_PENCE)).toContain("decimal value in pence");
    expect(rateValueHelp(BPMC_PENCE)).toContain("3-penny rate");
  });

  it("returns an empty string for missing or invalid values", () => {
    expect(formatRateValue(null)).toBe("");
    expect(formatRateValue("abc")).toBe("");
  });
});

describe("formatRateNumber", () => {
  it("drops trailing zeros for the edit form without rounding", () => {
    expect(formatRateNumber("3.00")).toBe("3");
    expect(formatRateNumber("12.50")).toBe("12.5");
    expect(formatRateNumber("18.75")).toBe("18.75");
    expect(formatRateNumber("")).toBe("");
  });
});
