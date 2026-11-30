import { describe, expect, it } from "vite-plus/test";
import {
  readThreadReadingMark,
  rememberThreadReadingMark,
  readExpandedKeys,
  rememberExpandedKeys,
} from "./threadReadingMark";

describe("regular thread reading position", () => {
  it("persists the row, inset, earlier real message and scoped disclosure independently from end following", () => {
    const state = {
      data: [
        { id: "reply", type: "message" },
        { id: "fold", type: "work-toggle" },
      ],
      start: 1,
      scroll: 214,
      isAtEnd: false,
      positionByKey: () => 200,
    };
    rememberThreadReadingMark("host/ember", state);
    expect(readThreadReadingMark("host/ember")).toEqual({
      row: "fold",
      inset: 14,
      through: "reply",
    });
    expect(readThreadReadingMark("other/ember")).toBeNull();
    rememberExpandedKeys("host/ember", "groups", ["fold"]);
    rememberThreadReadingMark("host/ember", { ...state, isAtEnd: true });
    expect(readThreadReadingMark("host/ember")).toBeNull();
    expect(readExpandedKeys("host/ember", "groups")).toEqual(["fold"]);
    expect(readExpandedKeys("other/ember", "groups")).toEqual([]);
  });
});
