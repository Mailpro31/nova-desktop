import { expect, test, type Page } from "@playwright/test";
import { mockTauri } from "./tauriMock";

/**
 * Lire ses notes confortablement, et se les faire lire.
 *
 * Deux aides dont l'effet est établi pour un élève dyslexique : l'espacement
 * du texte, et la lecture à voix haute. L'une se règle une fois et vaut pour
 * toute l'application ; l'autre se déclenche sur chaque dictée de l'historique.
 */

const session = {
  server_url: "https://campus.example.edu",
  email: "student@example.edu",
};

const school = {
  server_url: "https://campus.example.edu",
  organization_type: "education",
  organization: {
    id: "example-school",
    name: "Example Engineering School",
    shortName: "EES",
    managed: true,
  },
  capabilities: { dictation: true, rewrite: true, styles: true, history: true },
  auth_methods: ["email_code"],
};

const NOTE = "Chapitre 3 : la photosynthèse produit du dioxygène.";

/** La synthèse vocale du navigateur, remplacée par un témoin. */
async function recordSpeech(page: Page) {
  await page.addInitScript(() => {
    const spoken: string[] = [];
    Object.defineProperty(window, "__spoken", { value: spoken });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        speak: (utterance: SpeechSynthesisUtterance) =>
          spoken.push(utterance.text),
        cancel: () => undefined,
        // Aucune voix : un objet simple ne peut pas tenir lieu de
        // `SpeechSynthesisVoice`, que le navigateur exige. Le choix de la voix
        // est couvert par `src/lib/speech.test.ts` ; ici, c'est le texte lu.
        getVoices: () => [],
        speaking: false,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
    });
  });
}

test.describe("reading comfort", () => {
  test("a Style choice stays fully coloured with the widest spacing", async ({
    page,
  }) => {
    await page.addInitScript(() =>
      localStorage.setItem(
        "nova.readingComfort",
        JSON.stringify({ spacing: "wider", font: "readable" }),
      ),
    );
    await mockTauri(page, {
      onboardingCompleted: true,
      prompts: [
        { id: "nova_style_email", name: "E-mail", prompt: "E-mail" },
        { id: "nova_style_notes", name: "Notes", prompt: "Notes" },
      ],
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Styles", exact: true }).click();
    await page.getByRole("button", { name: /My rules by app/ }).click();
    await page.getByRole("button", { name: "Add an app" }).click();

    const choices = page.getByRole("dialog").locator("button[aria-pressed]");
    await expect(choices.first()).toBeVisible();
    // La couleur couvre le bouton : aucun vide entre elle et le contour.
    const gaps = await choices.evaluateAll((buttons) =>
      buttons.map((button) => {
        const outer = button.getBoundingClientRect();
        const colour = button.firstElementChild!.getBoundingClientRect();
        return Math.max(
          outer.height - colour.height,
          outer.width - colour.width,
        );
      }),
    );
    expect(gaps.length).toBeGreaterThan(1);
    expect(Math.max(...gaps)).toBeLessThan(0.5);
  });

  test("wider spacing applies to the whole app and survives a restart", async ({
    page,
  }) => {
    await mockTauri(page, {
      session,
      config: school,
      onboardingCompleted: true,
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: /^Reading/ }).click();

    await page
      .getByRole("radiogroup", { name: "Letter and line spacing" })
      .getByRole("radio", { name: "Widest" })
      .click();

    const spacing = () =>
      page.getByRole("heading", { name: "Settings" }).evaluate((element) => {
        const style = getComputedStyle(element);
        return parseFloat(style.letterSpacing) / parseFloat(style.fontSize);
      });
    // 0,12 em : la valeur du critère WCAG 1.4.12.
    await expect.poll(spacing).toBeGreaterThan(0.11);

    // Au redémarrage, Nova rouvre l'accueil : on revient aux Réglages pour
    // mesurer au même endroit.
    await page.reload();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect.poll(spacing).toBeGreaterThan(0.11);
    await page.getByRole("button", { name: /^Reading/ }).click();
    await expect(
      page
        .getByRole("radiogroup", { name: "Letter and line spacing" })
        .getByRole("radio", { name: "Widest" }),
    ).toBeChecked();
  });

  test("a dictation can be read aloud from the history", async ({ page }) => {
    await recordSpeech(page);
    await mockTauri(page, {
      session,
      config: school,
      onboardingCompleted: true,
      historyEntries: [
        {
          id: 1,
          file_name: "rec-1.wav",
          timestamp: Math.floor(Date.now() / 1000) - 60,
          saved: false,
          title: "",
          transcription_text: NOTE,
          post_processed_text: null,
          post_process_prompt: null,
          post_process_requested: false,
        },
      ],
    });
    await page.goto("/");
    await page.getByRole("button", { name: "History", exact: true }).click();

    await page.getByRole("button", { name: "Read the text aloud" }).click();

    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { __spoken: string[] }).__spoken,
        ),
      )
      .toEqual([NOTE]);
  });
});
