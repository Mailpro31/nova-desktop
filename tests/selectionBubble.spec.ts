import { expect, test, type Page } from "@playwright/test";
import { mockTauri } from "./tauriMock";

/**
 * Une réponse de Nova part dans les notes avec sa mise en forme.
 *
 * La bulle copiait le Markdown tel quel : « ** » et « - » arrivaient dans
 * OneNote. Et l'application de notes choisie par l'élève ne servait nulle part.
 */
type Calls = typeof window & {
  __TAURI_INTERNALS__: {
    invoke: (cmd: string, args?: unknown, options?: unknown) => unknown;
  };
  __CALLS__: [string, unknown][];
  __NOVA_TEST_EMIT__?: (event: string, payload: unknown) => boolean;
};
const RESULT = "**Bernoulli** :\n\n- pression\n- vitesse";

test.beforeEach(async ({ page }) => {
  await mockTauri(page, { language: "fr" });
  await page.addInitScript((result) => {
    const w = window as Calls;
    const original = w.__TAURI_INTERNALS__.invoke;
    w.__CALLS__ = [];
    w.__TAURI_INTERNALS__.invoke = (cmd, args, options) => {
      if (cmd === "execute_organization_command") {
        return Promise.resolve({ text: result });
      }
      if (/copy_formatted|write_text|open_url|selection_bubble/.test(cmd)) {
        if (!cmd.includes("selection_bubble")) w.__CALLS__.push([cmd, args]);
        return Promise.resolve(null);
      }
      return original(cmd, args, options);
    };
  }, RESULT);
  await page.goto("/src/bubble/index.html");
});

async function select(page: Page, text: string, editable: boolean) {
  await expect
    .poll(async () => {
      await page.evaluate(
        (payload) =>
          (window as Calls).__NOVA_TEST_EMIT__?.(
            "selection-bubble-show",
            payload,
          ),
        { text, editable, target: { process: "winword.exe" } },
      );
      return page.getByRole("button").count();
    })
    .toBeGreaterThan(0);
}

test("la réponse part vers OneNote, mise en forme comprise", async ({
  page,
}) => {
  await select(page, "La pression baisse quand la vitesse monte ici.", false);
  await page.getByRole("button", { name: "Expliquer" }).click();
  await page.getByRole("button", { name: "Envoyer vers OneNote" }).click();
  await expect(page.getByText("collez-le dans OneNote")).toBeVisible();
  const calls = await page.evaluate(() => (window as Calls).__CALLS__);
  expect(calls[0]).toEqual(["copy_formatted_text", { text: RESULT }]);
  expect(JSON.stringify(calls[1])).toContain("onenote.com");
});

for (const editable of [true, false]) {
  test(`les boutons de la réponse tiennent sur une ligne (éditable : ${editable})`, async ({
    page,
  }) => {
    await select(page, "je pence que sa marche pas du tout", editable);
    await page
      .getByRole("button", { name: editable ? "Corriger" : "Expliquer" })
      .click();
    const footer = page.locator("footer");
    await expect(footer).toBeVisible();
    expect((await footer.boundingBox())!.height).toBeLessThanOrEqual(50);
    expect(
      await footer.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
  });
}

test("« Remplacer » refusé : le résultat reste là, et se copie", async ({
  page,
}) => {
  await page.evaluate(() => {
    const internals = (window as Calls).__TAURI_INTERNALS__;
    const original = internals.invoke;
    internals.invoke = (cmd, args, options) =>
      cmd === "selection_bubble_replace"
        ? Promise.reject({ kind: "TargetChanged" })
        : original(cmd, args, options);
  });
  await select(page, "je pence que sa marche pas du tout", true);
  await page.getByRole("button", { name: "Corriger" }).click();
  await page.getByRole("button", { name: "Remplacer" }).click();
  await expect(page.getByRole("alert")).toContainText("Copiez le résultat");
  await expect(page.getByText("Bernoulli")).toBeVisible();
  await expect(page.getByRole("button", { name: "Copier" })).toBeVisible();
});

test("une consigne libre et une langue choisie partent vers l'IA", async ({
  page,
}) => {
  await page.evaluate(() => {
    const w = window as Calls;
    const original = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (cmd, args, options) => {
      if (cmd === "execute_organization_command") w.__CALLS__.push([cmd, args]);
      return original(cmd, args, options);
    };
  });
  const sent = async () =>
    JSON.stringify(await page.evaluate(() => (window as Calls).__CALLS__));

  await select(page, "je pence que sa marche pas du tout", true);
  await page.getByRole("button", { name: "Plus d'actions" }).click();
  await page.getByRole("button", { name: "Demander autre chose" }).click();
  await page.getByRole("textbox").fill("Écris-le pour un professeur");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Bernoulli")).toBeVisible();
  expect(await sent()).toContain("Écris-le pour un professeur");

  await select(page, "je pence que sa marche pas du tout", true);
  await page.getByRole("button", { name: "Traduire" }).click();
  await page.getByRole("button", { name: /^Anglais/i }).click();
  await expect(page.getByText("Bernoulli")).toBeVisible();
  expect((await sent()).toLowerCase()).toContain("english");
});

test("réglages de lecture au maximum : rien n'est écrasé ni coupé", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "nova.readingComfort",
      JSON.stringify({
        textSize: "larger",
        spacing: "wider",
        font: "readable",
      }),
    );
    const w = window as Calls & { __SIZE__?: number[] };
    const original = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (cmd, args, options) => {
      if (cmd === "selection_bubble_layout") {
        const { width, height } = args as { width: number; height: number };
        w.__SIZE__ = [width, height];
      }
      return original(cmd, args, options);
    };
  });
  await page.goto("/src/bubble/index.html");
  await select(page, "La portance dépend de la vitesse.", true);
  await page.getByRole("button", { name: "Corriger" }).click();

  const logo = page.getByRole("button", { name: /OneNote/ });
  await expect(logo).toBeVisible();
  const box = (await logo.boundingBox())!;
  expect(Math.abs(box.width - box.height)).toBeLessThan(1);

  // La fenêtre Windows prend la taille annoncée : trop petite, elle coupe la bulle.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const [width, height] = (window as { __SIZE__?: number[] }).__SIZE__!;
        const rect = document
          .querySelector("#root > div")!
          .getBoundingClientRect();
        return Math.max(
          Math.abs(width - rect.width),
          Math.abs(height - rect.height),
        );
      }),
    )
    .toBeLessThanOrEqual(1);
});

test("texte que l'IA n'a pas compris : la bulle le dit simplement", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as Calls;
    const original = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (cmd, args, options) =>
      cmd === "execute_organization_command"
        ? Promise.reject(
            'HTTP 422: {"detail":{"code":"COMMAND_REFUSED","reason":"chatbot-answer"}}',
          )
        : original(cmd, args, options);
  });
  await page.goto("/src/bubble/index.html");
  await select(page, "euh", true);
  await page.getByRole("button", { name: "Corriger" }).click();
  await expect(page.getByText("Je n’ai pas compris")).toBeVisible();
});

test("texte trop long : rien n'est envoyé, la bulle propose l'IA de l'élève", async ({
  page,
}) => {
  await page.evaluate(() => {
    const w = window as Calls & { sent?: number };
    const original = w.__TAURI_INTERNALS__.invoke;
    w.sent = 0;
    w.__TAURI_INTERNALS__.invoke = (cmd, args, options) => {
      if (cmd === "execute_organization_command") w.sent = (w.sent ?? 0) + 1;
      return original(cmd, args, options);
    };
  });
  await select(page, "La portance. ".repeat(500), true);
  await page.getByRole("button", { name: "Corriger" }).click();
  await expect(page.getByText("Ce texte est trop long")).toBeVisible();
  await expect(page.getByRole("button", { name: /Demander à/ })).toBeVisible();
  expect(await page.evaluate(() => (window as { sent?: number }).sent)).toBe(0);
});

test("« Agrandir » montre toute la réponse, et tient dans l'écran", async ({
  page,
}) => {
  await page.evaluate(() => {
    const internals = (window as Calls).__TAURI_INTERNALS__;
    const original = internals.invoke;
    internals.invoke = (cmd, args, options) =>
      cmd === "execute_organization_command"
        ? Promise.resolve({
            text: "La portance dépend de la vitesse. ".repeat(30),
          })
        : original(cmd, args, options);
  });
  await select(page, "La portance dépend de la vitesse.", true);
  await page.getByRole("button", { name: "Corriger" }).click();
  const text = page.locator(".overflow-y-auto");
  const hidden = () => text.evaluate((el) => el.scrollHeight - el.clientHeight);
  await expect(text).toBeVisible();
  expect(await hidden()).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Agrandir" }).click();
  await expect(page.getByRole("button", { name: "Réduire" })).toBeVisible();
  expect(await hidden()).toBeLessThanOrEqual(0);
  const box = (await page.locator("#root > div").boundingBox())!;
  const screenHeight = await page.evaluate(() => screen.availHeight);
  expect(box.height).toBeLessThanOrEqual(screenHeight);

  await page.getByRole("button", { name: "Réduire" }).click();
  expect(await hidden()).toBeGreaterThan(0);
});
