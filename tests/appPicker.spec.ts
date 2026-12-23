import { expect, test, type Page } from "@playwright/test";
import { mockTauri } from "./tauriMock";

/**
 * L'élève choisit une application ou un site sans écrire son nom : une faute
 * de frappe donnait une règle qui ne servait jamais.
 */
type Calls = typeof window & {
  __TAURI_INTERNALS__: {
    invoke: (cmd: string, args?: unknown, options?: unknown) => unknown;
  };
  __SAVED__: unknown[];
};

const session = {
  server_url: "https://campus.example.edu",
  email: "student@example.edu",
};
const config = {
  server_url: "https://campus.example.edu",
  organization_type: "education",
  organization: { id: "example-school", name: "Example School", managed: true },
  capabilities: { dictation: true, rewrite: true, styles: true },
  auth_methods: ["email_code"],
};

test.beforeEach(async ({ page }) => {
  await mockTauri(page, { session, config, onboardingCompleted: true });
  await page.addInitScript(() => {
    const w = window as Calls;
    const original = w.__TAURI_INTERNALS__.invoke;
    w.__SAVED__ = [];
    w.__TAURI_INTERNALS__.invoke = async (cmd, args, options) => {
      if (cmd === "list_app_choices")
        return [
          { id: "winword.exe", name: "Word", icon: null, open: true },
          { id: "excel.exe", name: "Excel", icon: null, open: false },
        ];
      if (cmd === "update_auto_style_config") {
        w.__SAVED__.push(args);
        return null;
      }
      if (cmd === "get_organization_vocabulary")
        throw "network error: error sending request for url (http://localhost:8790/api/vocabulary)";
      const result = await original(cmd, args, options);
      return cmd === "get_app_settings"
        ? {
            ...(result as object),
            post_process_selected_prompt_id: "auto",
            auto_style_rules: {},
            auto_style_blocklist: [],
          }
        : result;
    };
  });
  await page.goto("/");
});

const open = (page: Page, name: string) =>
  page.getByRole("navigation").getByRole("button", { name }).click();

async function addRule(page: Page) {
  await open(page, "Styles");
  await page.getByRole("button", { name: "My rules by app" }).click();
  await page.getByRole("button", { name: "Add an app" }).click();
  await page.getByRole("button", { name: "Add an app" }).last().click();
}

const saved = (page: Page) =>
  page.evaluate(() => JSON.stringify((window as Calls).__SAVED__));

test("une application du poste se choisit dans la liste", async ({ page }) => {
  await addRule(page);
  await expect(page.getByText("Open now")).toBeVisible();
  await page.screenshot({
    path: process.env.SHOT ?? "test-results/picker.png",
  });
  await page.getByRole("searchbox").fill("exc");
  await page.getByRole("searchbox").press("Enter");
  await expect(page.getByRole("button", { name: /Excel/ })).toBeVisible();
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => saved(page)).toContain("excel.exe");
});

test("une adresse collée devient un site", async ({ page }) => {
  await addRule(page);
  await page
    .getByRole("searchbox")
    .fill("https://www.moodle.example.edu/course/view.php?id=12");
  await page.getByRole("searchbox").press("Enter");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => saved(page)).toContain("https://moodle.example.edu");
  expect(await saved(page)).not.toContain("view.php");
});

test("un serveur éteint se dit simplement dans « Mes mots »", async ({
  page,
}) => {
  await open(page, "My words");
  await expect(page.getByRole("alert")).toContainText("cannot be reached");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByText("No words yet.")).toHaveCount(0);
  await expect(page.getByText(/localhost/)).toHaveCount(0);
});
