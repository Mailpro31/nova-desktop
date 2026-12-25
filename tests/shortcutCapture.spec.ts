import { expect, test, type Page } from "@playwright/test";
import { mockTauri } from "./tauriMock";

/**
 * L'écoute native des touches entend tout Windows. Fenêtre de Nova en
 * arrière-plan, une touche tapée ailleurs ne doit pas devenir le raccourci.
 */

type TestWindow = typeof window & {
  __calls: string[];
  __NOVA_TEST_EMIT__: (event: string, payload: unknown) => boolean;
  __TAURI_INTERNALS__: {
    invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  };
};

const calls = (page: Page) =>
  page.evaluate(() => (window as unknown as TestWindow).__calls);

const press = (page: Page, ...events: [hotkey: string, down: boolean][]) =>
  page.evaluate((list) => {
    for (const [hotkey_string, is_key_down] of list)
      (window as unknown as TestWindow).__NOVA_TEST_EMIT__("handy-keys-event", {
        hotkey_string,
        is_key_down,
      });
  }, events);

const count = async (page: Page, call: string) =>
  (await calls(page)).filter((item) => item === call).length;

test("la capture s'arrête quand Nova perd le focus, et reprend au retour", async ({
  page,
}) => {
  await mockTauri(page);
  await page.addInitScript(() => {
    const w = window as unknown as TestWindow;
    w.__calls = [];
    const original = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (/handy_keys_recording|_binding$/.test(cmd))
        w.__calls.push(
          cmd === "change_binding" ? `${cmd}:${args?.binding}` : cmd,
        );
      if (cmd === "change_binding")
        return {
          success: true,
          binding: { id: args?.id, current_binding: args?.binding },
          error: null,
        };
      const result = await original(cmd, args);
      return cmd === "get_app_settings"
        ? { ...(result as object), keyboard_implementation: "handy_keys" }
        : result;
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: /^Dictation key/ }).click();
  await expect.poll(() => count(page, "start_handy_keys_recording")).toBe(1);
  // React monte deux fois en développement : on compte à partir d'ici.
  await page.evaluate(() => {
    (window as unknown as TestWindow).__calls = [];
  });

  // Alt+Tab : l'Alt déjà tenu ne devient pas le raccourci.
  await press(
    page,
    ["alt_left", true],
    ["alt_left+tab", true],
    ["alt_left+tab", false],
    ["alt_left", false],
  );
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect.poll(() => count(page, "resume_binding")).toBe(1);
  expect(await count(page, "stop_handy_keys_recording")).toBe(1);

  await press(page, ["a", true], ["a", false]);

  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => count(page, "start_handy_keys_recording")).toBe(1);
  await press(page, ["f8", true], ["f8", false]);
  await expect.poll(() => count(page, "change_binding:f8")).toBe(1);
  expect(
    (await calls(page)).filter((item) => item.startsWith("change_binding")),
  ).toEqual(["change_binding:f8"]);
});
