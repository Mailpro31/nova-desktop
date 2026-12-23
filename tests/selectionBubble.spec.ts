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
            text: "La portance dépend de la vitesse. ".repeat(24),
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

/** Remplace la réponse de Nova, et celle de « Remplacer », pour un test. */
async function answer(page: Page, text: string, replace: unknown = null) {
  await page.evaluate(
    ([text, replace]) => {
      const w = window as Calls;
      const original = w.__TAURI_INTERNALS__.invoke;
      w.__TAURI_INTERNALS__.invoke = (cmd, args, options) => {
        if (cmd === "execute_organization_command") {
          w.__CALLS__.push([cmd, args]);
          return Promise.resolve({ text });
        }
        if (cmd === "selection_bubble_replace" && replace) {
          return Promise.reject(replace);
        }
        return original(cmd, args, options);
      };
    },
    [text, replace] as const,
  );
}

test("mots difficiles : un par ligne, en gras, dans la langue du texte", async ({
  page,
}) => {
  // Application en anglais, texte français : la réponse suit le texte.
  await mockTauri(page, { language: "en" });
  await page.reload();
  await answer(page, "Portance : force vers le haut\nTraînée : frein de l'air");
  await select(
    page,
    "La portance dépend de la vitesse et la traînée freine l'avion.",
    false,
  );
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Hard words" }).click();
  await expect(page.locator("strong")).toHaveText(["Portance", "Traînée"]);
  const [first, second] = await page
    .locator("strong")
    .evaluateAll((terms) => terms.map((t) => t.getBoundingClientRect().top));
  expect(second).toBeGreaterThan(first + 20);
  const calls = await page.evaluate(() => (window as Calls).__CALLS__);
  expect(JSON.stringify(calls)).toMatch(/"language":"fr"/);
});

test("« Remplacer » sans effet : la bulle le dit et garde le résultat", async ({
  page,
}) => {
  await answer(page, "Je pense que ça marche.", { kind: "Input" });
  await select(page, "je pence que sa marche", true);
  await page.getByRole("button", { name: "Corriger" }).click();
  await page.getByRole("button", { name: "Remplacer" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Le texte n’a pas été remplacé",
  );
  await expect(page.getByText("Je pense que ça marche.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Remplacer" })).toBeEnabled();
});

test("rien à corriger : la bulle le dit, sans « Remplacer »", async ({
  page,
}) => {
  await answer(page, "La portance dépend de la vitesse.");
  await select(page, "La portance dépend de la vitesse.", true);
  await page.getByRole("button", { name: "Corriger" }).click();
  await expect(page.getByText("Nova n’a rien changé")).toBeVisible();
  await expect(page.getByRole("button", { name: "Remplacer" })).toHaveCount(0);
});

test("réponse longue : le bas s'efface, sauf à la fin", async ({ page }) => {
  await answer(page, "La portance dépend de la vitesse. ".repeat(24));
  await select(page, "La portance dépend de la vitesse.", false);
  await page.getByRole("button", { name: "Expliquer" }).click();
  const text = page.locator(".bubble-scroll");
  const fade = () =>
    text.evaluate((el) =>
      parseFloat(getComputedStyle(el).getPropertyValue("--bubble-fade")),
    );
  await expect.poll(fade).toBeGreaterThan(20);
  await text.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect.poll(fade).toBeLessThan(2);
});

test("allemand et grand texte espacé : aucun nom ne sort de la bulle", async ({
  page,
}) => {
  await mockTauri(page, { language: "de" });
  await page.addInitScript(() =>
    localStorage.setItem(
      "nova.readingComfort",
      JSON.stringify({
        textSize: "larger",
        spacing: "wider",
        font: "readable",
      }),
    ),
  );
  await page.reload();
  await select(page, "La portance dépend de la vitesse.", false);
  await page.locator("#root button").last().click();
  const long = page.getByRole("button", { name: "Zusammenfassen" });
  await expect(long).toBeVisible();
  const box = (await page.locator("#root > div").boundingBox())!;
  const button = (await long.boundingBox())!;
  expect(button.x + button.width).toBeLessThanOrEqual(box.x + box.width - 8);
});
