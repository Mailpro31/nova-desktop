import { expect, test } from "bun:test";

import { isReservedKey, joinKeys } from "./shortcutKeys";

test("les modificateurs passent devant, dans l'ordre où ils sont tenus", () => {
  expect(joinKeys(["f9"])).toBe("f9");
  expect(joinKeys(["space", "shift", "ctrl"])).toBe("shift+ctrl+space");
});

test("Échap et Tab restent à la fenêtre, sauf dans une combinaison", () => {
  expect(isReservedKey("Escape")).toBe(true);
  expect(isReservedKey("tab")).toBe(true);
  expect(isReservedKey("alt+tab")).toBe(true);
  expect(isReservedKey("alt_left+shift+tab")).toBe(true);
  expect(isReservedKey("ctrl+tab")).toBe(false);
  expect(isReservedKey("ctrl+space")).toBe(false);
  expect(isReservedKey("f9")).toBe(false);
});
