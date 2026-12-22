import { expect, test, type Page } from "@playwright/test";
import { mockTauri } from "./tauriMock";

/**
 * Après le collage, la bulle dit ce qui s'est passé.
 *
 * Une mise au propre refusée ou trop lente collait la dictée brute, et
 * l'avertissement ne paraissait que dans la fenêtre principale, le plus souvent
 * cachée : l'élève croyait avoir un texte relu. Et un Style qui ne convenait
 * pas obligeait à passer par l'historique pour retrouver ses mots.
 */

const emit = (page: Page, event: string, payload: unknown) =>
  page.evaluate(
    ([name, value]) =>
      (
        window as typeof window & {
          __NOVA_TEST_EMIT__?: (event: string, payload: unknown) => boolean;
        }
      ).__NOVA_TEST_EMIT__?.(name as string, value),
    [event, payload] as const,
  );

/** Relance l'événement jusqu'à ce que l'écoute, asynchrone, soit en place. */
async function show(
  page: Page,
  event: string,
  payload: unknown,
  selector: string,
) {
  await expect
    .poll(async () => {
      await emit(page, event, payload);
      return page.locator(selector).count();
    })
    .toBe(1);
}

/** La CI n'a pas Segoe UI : sa police, plus large, fausse une mesure en pixels. */
const WINDOWS_FONT = process.platform === "win32";

/** Aucun texte coupé : ni la carte, ni ses enfants ne débordent. */
const overflow = (page: Page, selector: string) =>
  page
    .locator(selector)
    .evaluate((el) =>
      [el, ...el.querySelectorAll("*")].some(
        (node) =>
          node.scrollWidth > node.clientWidth + 1 && node.clientWidth > 0,
      ),
    );

test.beforeEach(async ({ page }) => {
  await mockTauri(page, { language: "fr" });
  // Les commandes de la carte, notées à la place du moteur.
  await page.addInitScript(() => {
    const w = window as typeof window & {
      __calls: unknown[];
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args?: unknown) => Promise<unknown>;
      };
    };
    w.__calls = [];
    const original = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (cmd, args) => {
      if (cmd === "undo_last_dictation" || cmd === "dismiss_recording_overlay")
        w.__calls.push([cmd, args]);
      return original(cmd, args);
    };
  });
  await page.goto("/src/overlay/index.html");
});

const calls = (page: Page) =>
  page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);

test("un texte réécrit peut revenir aux mots dictés, ou être annulé", async ({
  page,
}) => {
  await page.setViewportSize({ width: 340, height: 42 });
  const payload = { style: "Notes de cours", can_undo: true };
  await show(page, "after-paste", payload, ".safter");
  await expect(page.locator(".safter")).toContainText("Notes de cours");
  expect(await overflow(page, ".safter")).toBe(false);

  await page.getByRole("button", { name: "Texte dicté" }).click();
  await page.getByRole("button", { name: "Annuler" }).click();
  expect(await calls(page)).toEqual([
    ["undo_last_dictation", { restoreRaw: true }],
    ["undo_last_dictation", { restoreRaw: false }],
  ]);
});

test("une dictée collée sans mise au propre est annoncée", async ({ page }) => {
  await page.setViewportSize({ width: 340, height: 42 });
  await show(
    page,
    "after-paste",
    { style: null, can_undo: false },
    ".safter .smissed",
  );
  await expect(page.locator(".safter")).toContainText("sans mise au propre");
  if (WINDOWS_FONT) {
    expect(await overflow(page, ".safter")).toBe(false);
  }
  await expect(page.getByRole("button", { name: "Annuler" })).toHaveCount(0);
});

test("la carte s'efface seule, sauf sous la souris", async ({ page }) => {
  await page.setViewportSize({ width: 340, height: 42 });
  await show(
    page,
    "after-paste",
    { style: "E-mail", can_undo: true },
    ".safter",
  );
  await page.locator(".ov-stage").hover();
  await page.waitForTimeout(6500);
  expect(await calls(page)).toEqual([]);
  await page
    .locator(".ov-stage")
    .dispatchEvent("mouseout", { relatedTarget: null, bubbles: true });
  await expect
    .poll(() => calls(page), { timeout: 8000 })
    .toEqual([["dismiss_recording_overlay", {}]]);
});

test("une transcription en échec se voit dans la bulle", async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 88 });
  await show(page, "transcription-failed", true, ".scapture-error");
  await expect(page.locator(".scapture-error")).toContainText("historique");
  if (!WINDOWS_FONT) return;
  expect(
    await page.evaluate(
      () => document.querySelector(".scapture-error")!.scrollHeight,
    ),
  ).toBeLessThanOrEqual(88);
});

// L'anglais est le plus long des 22 langues : quatre lignes.
for (const language of ["fr", "en"]) {
  test(`le message « pas bien entendu » tient dans sa fenêtre (${language})`, async ({
    page,
  }) => {
    test.skip(!WINDOWS_FONT, "mesure propre à Segoe UI");
    await mockTauri(page, { language });
    await page.goto("/src/overlay/index.html");
    await show(page, "transcription-unclear", null, ".scapture-error");
    await expect(page.locator(".scapture-error")).toContainText(
      language === "en" ? "nothing" : "rien",
      { ignoreCase: true },
    );
    const box = await page.locator(".scapture-error").boundingBox();
    // La hauteur native vit dans `overlay.rs` (OVERLAY_ERROR_HEIGHT).
    expect(box!.height).toBeLessThanOrEqual(88);
  });
}

test("la bulle nomme le Style qui s'applique", async ({ page }) => {
  await page.setViewportSize({ width: 218, height: 42 });
  await show(page, "show-overlay", "transcribing", ".sworking-base");
  await expect(page.locator(".swork-label")).toHaveText("Mise au propre…");
  await emit(page, "dictation-style", "E-mail");
  await expect(page.locator(".swork-label")).toHaveText("Style E-mail…");
});
