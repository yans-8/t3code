import { expect, it, vi } from "vite-plus/test";

vi.mock("react-native-reanimated", () => ({}));

const { chatTableHeaderOffset } = await import("./chatTableSticky");

it("keeps the header in place until the table reaches the visible top", () => {
  expect(chatTableHeaderOffset(100, 300, 400, 40)).toBe(0);
});

it("follows the visible top while the table passes under it", () => {
  expect(chatTableHeaderOffset(100, 20, 400, 40)).toBe(80);
});

it("stops at the last row so the header never leaves its table", () => {
  expect(chatTableHeaderOffset(100, -500, 400, 40)).toBe(360);
});
