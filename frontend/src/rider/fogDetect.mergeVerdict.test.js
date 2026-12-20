import { describe, expect, it } from "vitest";
import { mergeVerdict } from "./fogDetect";

describe("mergeVerdict (device + AWS Rekognition)", () => {
  it("keeps the device level when they agree", () => {
    expect(mergeVerdict("dense", true)).toBe("dense");
    expect(mergeVerdict("light", true)).toBe("light");
    expect(mergeVerdict("clear", false)).toBe("clear");
  });
  it("meets in the middle when they disagree", () => {
    expect(mergeVerdict("clear", true)).toBe("light");
    expect(mergeVerdict("dense", false)).toBe("light");
  });
});
