import { expect, test } from "@playwright/test";
import { mockTauri } from "./tauriMock";

const campusConfig = {
  server_url: "https://campus.example.edu",
  // La nature de l'organisation vient du serveur, jamais du poste : sans elle,
  // l'interface reste neutre et ne parle ni de campus ni d'établissement.
  organization_type: "education",
  organization: {
    id: "example-school",
    name: "Example Engineering School",
    shortName: "EES",
    campusName: "Paris",
    managed: true,
  },
  capabilities: {
    dictation: true,
    rewrite: true,
    styles: true,
    fileTranscription: true,
    aiSkills: true,
    personalization: true,
    engineeringNotes: true,
  },
  auth_methods: ["email_code"],
  ai_skills: { enabled: true, required: false, trackProgress: true },
  privacy: {
    verified: true,
    contentRetention: "not_stored",
    usageCounters: "counts_only",
    infrastructure: "campus",
  },
};

test.describe("Nova Campus", () => {
  test("IT configuration hides the server field", async ({ page }) => {
    await mockTauri(page, {
      session: null,
      config: campusConfig,
      onboardingCompleted: false,
    });
    await page.goto("/");
    // Une seule surface : le titre Campus, le champ e-mail et aucun champ
    // serveur, sans clic intermédiaire pour y arriver.
    await expect(
      page.getByRole("heading", { name: "Join your institution" }),
    ).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "School email" }),
    ).toBeVisible();
    await expect(page.getByLabel("Your institution's server")).toHaveCount(0);
  });

  test("manual setup validates email and handles an incorrect code", async ({
    page,
  }) => {
    // Premier lancement : sans session, un poste déjà configuré démarre
    // désormais en Personal. L'écran de connexion testé ici est celui du
    // premier lancement — voir `organizationOnboarding.spec.ts`.
    await mockTauri(page, {
      session: null,
      config: null,
      // Le serveur répond, sans déclarer sa nature : un hôte muet ne ferait
      // plus apparaître de champ e-mail, voir `organizationOnboarding.spec.ts`.
      serverConfig: {
        server_url: "https://campus.example.edu",
        auth_methods: ["email_code"],
      },
      onboardingCompleted: false,
    });
    await page.goto("/");
    await page
      .getByRole("button", { name: /advanced options/i })
      .click()
      .catch(() => {});
    // Aucune configuration locale : l'adresse est demandée sur cette surface,
    // et le vocabulaire reste neutre tant que ce serveur n'annonce rien.
    await page
      .getByLabel("Organization server")
      .fill("https://campus.example.edu");
    const emailField = page.getByRole("textbox", {
      name: "Organization email",
    });
    await emailField.fill("invalid");
    await expect(
      page.getByRole("button", { name: "Send the code" }),
    ).toBeDisabled();
    await emailField.fill("student@example.edu");
    await page.getByRole("button", { name: "Send the code" }).click();
    await expect(
      page.getByRole("heading", { name: "Check your inbox" }),
    ).toBeVisible();
    for (let position = 1; position <= 6; position += 1) {
      await page.getByLabel(`Code digit ${position}`).fill("0");
    }
    await expect(page.getByRole("alert")).toContainText("incorrect");
  });

  test("Microsoft Entra completes the desktop device-code flow", async ({
    page,
  }) => {
    await mockTauri(page, {
      session: null,
      config: { ...campusConfig, auth_methods: ["email_code", "entra"] },
      // Premier lancement, pour la même raison que le test précédent.
      onboardingCompleted: false,
    });
    await page.goto("/");
    const microsoft = page.getByRole("button", {
      name: "Continue with Microsoft",
    });
    await expect(microsoft).toBeEnabled();
    await microsoft.click();
    await expect(page.getByText("ABCD-EFGH")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "You're connected to EES" }),
    ).toBeVisible({ timeout: 5000 });
  });

  test("complete code connects and masks the account", async ({ page }) => {
    await mockTauri(page, {
      session: null,
      config: campusConfig,
      onboardingCompleted: false,
    });
    await page.goto("/");
    await page
      .getByRole("textbox", { name: "School email" })
      .fill("student@example.edu");
    await page.getByRole("button", { name: "Send the code" }).click();
    for (let position = 1; position <= 6; position += 1) {
      await page.getByLabel(`Code digit ${position}`).fill(String(position));
    }
    await expect(
      page.getByRole("heading", { name: "You're connected to EES" }),
    ).toBeVisible();
    await expect(page.getByText("s••••••@example.edu")).toBeVisible();
    await expect(page.getByText("https://campus.example.edu")).toHaveCount(0);
    await page.getByRole("button", { name: "Start using Nova" }).click();
    await expect(
      page.getByRole("heading", { name: "Recommended setup" }),
    ).toBeVisible();
  });

  test("a connected account resumes at setup without another login", async ({
    page,
  }) => {
    await mockTauri(page, {
      session: {
        server_url: "https://campus.example.edu",
        email: "student@example.edu",
      },
      config: campusConfig,
      onboardingCompleted: false,
      firstRunCompleted: false,
      prompts: [{ id: "nova_style_notes", name: "Notes", prompt: "Notes" }],
    });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Recommended setup" }),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText("School email");
    await expect(page.locator("body")).not.toContainText("AI Essentials");
  });

  test("recommended setup reaches a real first dictation before styles", async ({
    page,
  }) => {
    await mockTauri(page, {
      session: {
        server_url: "https://campus.example.edu",
        email: "student@example.edu",
      },
      config: campusConfig,
      onboardingCompleted: false,
      firstRunCompleted: false,
    });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Recommended setup" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Use recommended setup" }).click();
    // Le calibrage de la voix précède la première dictée ; il est facultatif.
    await expect(
      page.getByRole("heading", { name: "Let Nova learn your voice" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Skip", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Try Nova" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(
      "Nova does more than transcribe",
    );
    await page.evaluate(async () => {
      await window.__TAURI_INTERNALS__.invoke("trigger_transcription", {
        bindingId: "transcribe",
      });
    });
    await expect(
      page.getByText("Send Lucas the project update tomorrow morning."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Finish setup" }).click();
    await expect(
      page.getByRole("heading", { name: "Nova does more than transcribe" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Skip" }).click();
    // La bulle de sélection et une application par usage (24/10), facultatif.
    await expect(
      page.getByRole("heading", { name: "Your apps" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Skip" }).click();
    await expect(
      page.getByRole("heading", { name: "Nova is ready." }),
    ).toBeVisible();
  });

  test("the optional first dictation can be skipped without blocking setup", async ({
    page,
  }) => {
    await mockTauri(page, {
      session: {
        server_url: "https://campus.example.edu",
        email: "student@example.edu",
      },
      config: campusConfig,
      onboardingCompleted: false,
      firstRunCompleted: false,
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Use recommended setup" }).click();
    // Le calibrage de la voix précède la première dictée ; il est facultatif.
    await expect(
      page.getByRole("heading", { name: "Let Nova learn your voice" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Skip", exact: true }).click();
    await page.getByRole("button", { name: "Skip this step" }).click();
    await expect(
      page.getByRole("heading", { name: "Nova does more than transcribe" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Skip" }).click();
    // La bulle de sélection et une application par usage (24/10), facultatif.
    await expect(
      page.getByRole("heading", { name: "Your apps" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Skip" }).click();
    await expect(
      page.getByRole("heading", { name: "Nova is ready." }),
    ).toBeVisible();
  });

  test("restart after authentication never returns to the login screen", async ({
    page,
  }) => {
    await mockTauri(page, {
      session: {
        server_url: "https://campus.example.edu",
        email: "student@example.edu",
      },
      config: campusConfig,
      onboardingCompleted: false,
      firstRunCompleted: false,
    });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Recommended setup" }),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Join your campus");
  });

  test("Campus offline does not block Smart Setup", async ({ page }) => {
    await mockTauri(page, {
      session: {
        server_url: "https://campus.example.edu",
        email: "student@example.edu",
      },
      config: campusConfig,
      onboardingCompleted: false,
      firstRunCompleted: false,
      reachable: false,
    });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Recommended setup" }),
    ).toBeVisible();
    await expect(
      page.getByText("Dictating on this computer", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Use recommended setup" }),
    ).toBeEnabled();
  });

  test("stable navigation reaches Home, Campus, Styles, History and Settings", async ({
    page,
  }) => {
    await mockTauri(page, {
      session: {
        server_url: "https://campus.example.edu",
        email: "student@example.edu",
      },
      config: campusConfig,
      onboardingCompleted: true,
    });
    await page.setViewportSize({ width: 820, height: 600 });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Nova is ready." }),
    ).toBeVisible();

    await page
      .getByRole("button", {
        name: /My school.*Managed by Example Engineering School/,
      })
      .click();
    await expect(
      page.getByRole("heading", { name: "My school" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Styles" }).click();
    await expect(
      page.getByRole("heading", { name: "Writing Styles" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "History" }).click();
    await expect(page.getByRole("heading", { name: "History" })).toBeVisible();

    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(page.locator("body")).not.toHaveCSS("overflow-x", "scroll");
  });

  test("offline Campus says the computer is dictating on its own, without technical details on Home", async ({
    page,
  }) => {
    await mockTauri(page, {
      session: {
        server_url: "https://campus.example.edu",
        email: "student@example.edu",
      },
      config: campusConfig,
      onboardingCompleted: true,
      reachable: false,
    });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Dictating on this computer" }),
    ).toBeVisible();
    await expect(page.getByText("https://campus.example.edu")).toHaveCount(0);
    await page
      .getByRole("button", {
        name: /My school.*Dictating on this computer/,
      })
      .click();
    // Ce que l'école fournit s'ouvre depuis la première ligne de la page.
    await page
      .getByRole("main")
      .getByRole("button", { name: /Example Engineering School/ })
      .click();
    await expect(
      page.getByText("Currently paused", { exact: false }),
    ).toBeVisible();
  });

  test("keyboard navigation and modal focus stay predictable", async ({
    page,
  }) => {
    await mockTauri(page, {
      session: {
        server_url: "https://campus.example.edu",
        email: "student@example.edu",
      },
      config: campusConfig,
      onboardingCompleted: true,
    });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Nova is ready." }),
    ).toBeVisible();

    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Home" })).toBeFocused();
    // Accueil, Historique, puis le reste du menu.
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "History" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "History" })).toBeVisible();

    await page.getByRole("button", { name: "Home" }).click();
    const fileButton = page.getByRole("button", { name: "Transcribe a file" });
    await fileButton.focus();
    await page.keyboard.press("Enter");

    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("button", { name: "Close" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    // Le focus reste dans la fenêtre : il passe au dernier élément, puis revient.
    await expect(page.getByRole("button", { name: "Close" })).not.toBeFocused();
    await expect(page.getByRole("dialog").locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Close" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(fileButton).toBeFocused();
  });

  for (const { language, direction } of [
    { language: "fr", direction: "ltr" },
    { language: "de", direction: "ltr" },
    { language: "ar", direction: "rtl" },
    { language: "he", direction: "rtl" },
  ]) {
    test(`${language} stays readable in a narrow window`, async ({ page }) => {
      await mockTauri(page, {
        session: {
          server_url: "https://campus.example.edu",
          email: "student@example.edu",
        },
        config: campusConfig,
        onboardingCompleted: true,
        language,
      });
      await page.setViewportSize({ width: 390, height: 760 });
      await page.goto("/");

      await expect(page.getByRole("heading").first()).toBeVisible();
      await expect(page.locator("#root > div[dir]")).toHaveAttribute(
        "dir",
        direction,
      );
      const hasHorizontalOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(hasHorizontalOverflow).toBe(false);
    });
  }

  test("a Style card does not flee the pointer on its bottom edge", async ({
    page,
  }) => {
    await mockTauri(page, {
      session: {
        server_url: "https://campus.example.edu",
        email: "student@example.edu",
      },
      config: campusConfig,
      onboardingCompleted: true,
      prompts: [{ id: "nova_style_email", name: "E-mail", prompt: "x" }],
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Styles" }).click();
    const card = page.locator("button[aria-haspopup=dialog][aria-pressed]");
    await card.first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(900);
    const box = (await card.first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height - 1);
    // Le bord bas ne doit jamais passer au-dessus de la souris.
    const lowest = await card.first().evaluate(async (element) => {
      let bottom = Infinity;
      for (let frame = 0; frame < 40; frame += 1) {
        await new Promise(requestAnimationFrame);
        bottom = Math.min(bottom, element.getBoundingClientRect().bottom);
      }
      return bottom;
    });
    expect(lowest).toBeGreaterThanOrEqual(box.y + box.height - 1);
  });
});
