import { expect, test } from "@playwright/test";
import { mockTauri } from "./tauriMock";

const organization = {
  server_url: "https://nova.example.test",
  organization_type: "business",
  organization: { id: "example", name: "Example Company", managed: true },
  auth_methods: ["oidc"],
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("nova.organizationKindIntent", "business");
  });
});

for (const provider of [
  { type: "google_workspace", label: "Google" },
  { type: "oidc", label: "Example SSO" },
  { type: "microsoft_entra", label: "Microsoft" },
]) {
  test(`${provider.type} connects directly without Nova email verification`, async ({
    page,
  }) => {
    await mockTauri(page, {
      config: organization,
      onboardingCompleted: false,
      authProviders: {
        microsoft_entra: provider.type === "microsoft_entra",
        google_workspace: provider.type === "google_workspace",
        oidc: provider.type === "oidc",
        configs: [
          {
            id: "provider-selected",
            type: provider.type,
            display_name: provider.label,
          },
        ],
      },
    });
    await page.goto("/");
    const signIn = page.getByRole("button", {
      name: `Continue with ${provider.label}`,
      exact: true,
    });
    await expect(signIn).toBeEnabled();
    await expect(page.locator('input[type="email"]')).toHaveCount(0);
    await expect(page.locator('input[type="url"]')).toHaveCount(0);
    await signIn.click();
    await expect(
      page.getByRole("heading", {
        name: /You're connected to Example Company/,
      }),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText(
      /Nova Campus|Campus infrastructure|school|institution/i,
    );
    const recorded = await page.evaluate(() => ({
      sso: JSON.parse(localStorage.getItem("nova.test.sso") ?? "null"),
      emailRequested: localStorage.getItem("nova.test.emailRequested"),
    }));
    expect(recorded.sso.provider).toBe(provider.type);
    expect(recorded.sso.providerConfigId).toBe("provider-selected");
    expect(recorded.emailRequested).toBeNull();
  });
}

test("each configured OIDC identity provider is selectable", async ({
  page,
}) => {
  await mockTauri(page, {
    config: organization,
    onboardingCompleted: false,
    authProviders: {
      microsoft_entra: false,
      google_workspace: false,
      oidc: true,
      configs: [
        { id: "staff-sso", type: "oidc", display_name: "Staff SSO" },
        { id: "partner-sso", type: "oidc", display_name: "Partner SSO" },
      ],
    },
  });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Continue with Staff SSO" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Continue with Partner SSO" }).click();
  await expect(
    page.getByRole("heading", { name: /You're connected to/ }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("nova.test.sso")!).providerConfigId,
    ),
  ).toBe("partner-sso");
});

test("a company does not ask for a school account", async ({ page }) => {
  await mockTauri(page, { config: organization, onboardingCompleted: false });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /organization|Example Company/i }),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Join your campus");
  await expect(page.locator("body")).not.toContainText("School email");
});

test("a managed installation discovers its organization before sign-in", async ({
  page,
}) => {
  await mockTauri(page, {
    config: null,
    onboardingCompleted: false,
    deployment: {
      managed: true,
      organization_id: "acme",
      control_plane_origin: "https://api.novaspeak.app",
      error: null,
    },
    discovery: {
      organization: "acme",
      display_name: "Acme",
      service_endpoint: "https://nova.acme.example",
      deployment_mode: "dedicated",
      contract_version: 1,
    },
    authProviders: {
      microsoft_entra: false,
      google_workspace: true,
      oidc: false,
      configs: [
        {
          id: "acme-google",
          type: "google_workspace",
          display_name: "Google",
        },
      ],
    },
  });

  await page.goto("/");
  const signIn = page.getByRole("button", {
    name: "Continue with Google",
    exact: true,
  });
  await expect(signIn).toBeEnabled();
  await expect(page.getByText("Acme", { exact: true })).toBeVisible();
  await expect(page.locator('input[type="url"]')).toHaveCount(0);

  await signIn.click();
  const recorded = await page.evaluate(() => ({
    discovery: JSON.parse(
      localStorage.getItem("nova.test.discovery") ?? "null",
    ),
    sso: JSON.parse(localStorage.getItem("nova.test.sso") ?? "null"),
  }));
  expect(recorded.discovery).toEqual({
    discoveryBaseUrl: "https://api.novaspeak.app",
    organization: "acme",
    allowInsecureEndpoint: false,
  });
  expect(recorded.sso.serverUrl).toBe("https://nova.acme.example");
  expect(recorded.sso.organizationCode).toBe("acme");
});

test("the first organization journey reaches dictation before optional training", async ({
  page,
}) => {
  await mockTauri(page, {
    config: organization,
    onboardingCompleted: false,
    authProviders: {
      microsoft_entra: false,
      google_workspace: true,
      oidc: false,
      configs: [
        {
          id: "google",
          type: "google_workspace",
          display_name: "Google",
        },
      ],
    },
  });

  await page.goto("/");
  await page
    .getByRole("button", { name: "Continue with Google", exact: true })
    .click();
  await page.getByRole("button", { name: "Start using Nova" }).click();

  await expect(
    page.getByRole("heading", { name: "Recommended setup" }),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText(
    /Nova Campus|Campus connected|school|institution/i,
  );
  await expect(page.locator("body")).not.toContainText(
    "Write at the speed you think",
  );
  await page.getByRole("button", { name: "Use recommended setup" }).click();

  // Le calibrage de la voix vient avant la première dictée, pour qu'elle en
  // profite — mais il reste facultatif : la dictée ne doit jamais en dépendre.
  await expect(
    page.getByRole("heading", { name: "Let Nova learn your voice" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Skip", exact: true }).click();

  await expect(page.getByRole("heading", { name: "Try Nova" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(
    "Choose your writing style",
  );

  await page.evaluate(async () => {
    await window.__TAURI_INTERNALS__.invoke("trigger_transcription", {
      bindingId: "transcribe",
    });
  });
  await expect(
    page.getByText("Send Lucas the project update tomorrow morning."),
  ).toBeVisible();
});

test("restarting after sign-in resumes before the first dictation", async ({
  page,
}) => {
  await mockTauri(page, {
    session: {
      server_url: "https://nova.example.test",
      email: "member@example.test",
    },
    config: organization,
    onboardingCompleted: false,
    firstRunCompleted: false,
  });

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Recommended setup" }),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText(
    "Connect to your organization",
  );
});

test("managed discovery failure stays recoverable without asking for a server", async ({
  page,
}) => {
  await mockTauri(page, {
    config: null,
    onboardingCompleted: false,
    deployment: {
      managed: true,
      organization_id: "acme",
      control_plane_origin: "https://api.novaspeak.app",
      error: null,
    },
    discoveryError: { code: "DiscoveryUnavailable" },
  });

  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText(
    "could not find your organization's server",
  );
  await expect(page.locator('input[type="url"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again" })).toBeEnabled();
});

test("an SSO network error keeps the chosen provider available", async ({
  page,
}) => {
  await mockTauri(page, {
    config: organization,
    onboardingCompleted: false,
    authProviders: {
      microsoft_entra: false,
      google_workspace: true,
      oidc: false,
      configs: [
        {
          id: "google",
          type: "google_workspace",
          display_name: "Google",
        },
      ],
    },
    ssoError: { code: "NetworkError" },
  });

  await page.goto("/");
  const signIn = page.getByRole("button", {
    name: "Continue with Google",
    exact: true,
  });
  await signIn.click();
  await expect(page.getByRole("alert")).toContainText(
    "Could not reach the server",
  );
  await expect(signIn).toBeEnabled();
});

/**
 * Une seule surface de connexion.
 *
 * Le paquet Organization installé sans `/DEPLOYMENT_ID` ni `/MANAGED_CONFIG`
 * n'a aucune configuration locale à lire. C'est le cas réel d'un premier essai,
 * et il doit rester utilisable : la même interface neutre demande une adresse
 * e-mail — l'adresse du serveur se saisit dans les options avancées — puis se
 * complète sur place avec ce que ce serveur annonce.
 */
test.describe("single organization sign-in surface", () => {
  const campusIntent = async (page: import("@playwright/test").Page) => {
    // L'intention locale dit « campus » : elle ne doit rien changer à l'écran.
    // La nature d'une organisation appartient au serveur, pas au poste.
    await page.addInitScript(() => {
      localStorage.setItem("nova.organizationKindIntent", "campus");
    });
  };

  test("an unconfigured install asks for an email on the neutral surface", async ({
    page,
  }) => {
    await campusIntent(page);
    await mockTauri(page, {
      config: null,
      serverConfig: null,
      onboardingCompleted: false,
    });
    await page.goto("/");

    await expect(
      page.getByRole("heading", { name: "Connect to your organization" }),
    ).toBeVisible();
    // La question posée est une adresse : personne ne connaît l'URL de son
    // organisation.
    await expect(page.getByLabel(/organization email/i)).toBeVisible();
    await expect(page.getByLabel("Organization server")).toHaveCount(0);
    // L'adresse du serveur reste saisissable, une fois demandée.
    await page.getByRole("button", { name: /advanced options/i }).click();
    await expect(page.getByLabel("Organization server")).toBeVisible();
    // Ni retour vers un écran d'accueil inutile.
    await expect(
      page.getByRole("button", { name: "Back", exact: true }),
    ).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(
      /Nova Campus|Join your campus|School email|Campus server|institution/i,
    );
  });

  test("a server announcing SSO fills the same surface in place", async ({
    page,
  }) => {
    await campusIntent(page);
    await mockTauri(page, {
      config: null,
      serverConfig: {
        server_url: "https://nova.example.test",
        organization_type: "business",
        organization: { id: "example", name: "Example Company", managed: true },
        auth_methods: ["oidc"],
      },
      onboardingCompleted: false,
      authProviders: {
        microsoft_entra: false,
        google_workspace: false,
        oidc: true,
        configs: [{ id: "corp-sso", type: "oidc", display_name: "Corp SSO" }],
      },
    });
    await page.goto("/");
    await page
      .getByRole("button", { name: /advanced options/i })
      .click()
      .catch(() => {});

    const server = page.getByLabel("Organization server");
    await server.fill("https://nova.example.test");

    const signIn = page.getByRole("button", {
      name: "Continue with Corp SSO",
      exact: true,
    });
    await expect(signIn).toBeEnabled();
    // Un serveur qui n'annonce que du SSO ne réclame aucune adresse e-mail.
    await expect(page.locator('input[type="email"]')).toHaveCount(0);
    // Et l'adresse reste corrigeable : aucune seconde page n'a été ouverte.
    await expect(server).toBeVisible();
    await expect(page.getByText("Example Company")).toBeVisible();
  });

  test("a server announcing email_code reveals the email field on the same surface", async ({
    page,
  }) => {
    await campusIntent(page);
    await mockTauri(page, {
      config: null,
      serverConfig: {
        server_url: "https://nova.example.test",
        organization_type: "business",
        organization: { id: "example", name: "Example Company", managed: true },
        auth_methods: ["email_code"],
      },
      onboardingCompleted: false,
    });
    await page.goto("/");

    await page.getByRole("button", { name: /advanced options/i }).click();
    await page
      .getByLabel("Organization server")
      .fill("https://nova.example.test");

    const email = page.getByRole("textbox", { name: "Work email" });
    await expect(email).toBeVisible();
    await expect(page.getByLabel("Organization server")).toBeVisible();
    await email.fill("member@example.test");
    await page.getByRole("button", { name: "Send the code" }).click();
    await expect(
      page.getByRole("heading", { name: "Check your inbox" }),
    ).toBeVisible();
  });

  test("campus wording only appears once the server announces education", async ({
    page,
  }) => {
    await mockTauri(page, {
      config: null,
      serverConfig: {
        server_url: "https://nova.school.test",
        organization_type: "education",
        organization: {
          id: "example-school",
          name: "Example Engineering School",
          shortName: "EES",
          managed: true,
        },
        auth_methods: ["email_code"],
      },
      onboardingCompleted: false,
    });
    await page.goto("/");
    await page
      .getByRole("button", { name: /advanced options/i })
      .click()
      .catch(() => {});

    await expect(page.locator("body")).not.toContainText("Join your campus");
    await page
      .getByLabel("Organization server")
      .fill("https://nova.school.test");

    await expect(
      page.getByRole("heading", { name: "Join your institution" }),
    ).toBeVisible();
    await expect(page.getByLabel("Your institution's server")).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "School email" }),
    ).toBeVisible();
  });

  test("a business server keeps professional wording", async ({ page }) => {
    await campusIntent(page);
    await mockTauri(page, {
      config: null,
      serverConfig: {
        server_url: "https://nova.example.test",
        organization_type: "business",
        organization: { id: "example", name: "Example Company", managed: true },
        auth_methods: ["email_code"],
      },
      onboardingCompleted: false,
    });
    await page.goto("/");
    await page
      .getByRole("button", { name: /advanced options/i })
      .click()
      .catch(() => {});
    await page
      .getByLabel("Organization server")
      .fill("https://nova.example.test");

    await expect(
      page.getByRole("heading", { name: "Connect to your organization" }),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText(
      /Nova Campus|Join your campus|School email|institution/i,
    );
  });

  /**
   * Constaté sur un serveur Nova réel, pas sur une fixture : il répond
   * `campusName: ""` pour une organisation sans site nommé, et le poste
   * affichait alors « Nova Campus » à la place du nom réel.
   */
  test("an organization with empty optional fields keeps its real name", async ({
    page,
  }) => {
    await campusIntent(page);
    await mockTauri(page, {
      config: null,
      serverConfig: {
        server_url: "https://nova.example.test",
        organization_type: "business",
        organization: {
          id: "ipsa",
          name: "IPSA",
          shortName: "IPSA",
          campusName: "",
          managed: true,
        },
        auth_methods: ["email_code"],
      },
      onboardingCompleted: false,
    });
    await page.goto("/");
    await page
      .getByRole("button", { name: /advanced options/i })
      .click()
      .catch(() => {});
    await page
      .getByLabel("Organization server")
      .fill("https://nova.example.test");

    await expect(page.getByText("IPSA", { exact: true })).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Nova Campus");
  });

  test("a wrong server address stays correctable on the same surface", async ({
    page,
  }) => {
    await campusIntent(page);
    await mockTauri(page, {
      config: null,
      serverConfig: {
        server_url: "https://nova.example.test",
        organization_type: "business",
        organization: { id: "example", name: "Example Company", managed: true },
        auth_methods: ["oidc"],
      },
      onboardingCompleted: false,
      authProviders: {
        microsoft_entra: false,
        google_workspace: false,
        oidc: true,
        configs: [{ id: "corp-sso", type: "oidc", display_name: "Corp SSO" }],
      },
    });
    await page.goto("/");
    await page
      .getByRole("button", { name: /advanced options/i })
      .click()
      .catch(() => {});

    const server = page.getByLabel("Organization server");
    await server.fill("https://wrong.example.test");
    await expect(
      page.getByRole("button", { name: "Continue with Corp SSO", exact: true }),
    ).toBeEnabled();

    // Effacer l'adresse retire ce que le serveur avait annoncé : la surface
    // réagit à l'adresse au lieu d'avoir navigué ailleurs.
    await server.fill("");
    await expect(
      page.getByRole("button", { name: "Continue with Corp SSO" }),
    ).toHaveCount(0);
    await expect(server).toBeVisible();

    // Et l'adresse corrigée repart, sans un seul changement d'écran.
    await server.fill("https://nova.example.test");
    await expect(
      page.getByRole("button", { name: "Continue with Corp SSO", exact: true }),
    ).toBeEnabled();
    await expect(server).toHaveValue("https://nova.example.test");
  });
});

/**
 * La dictée locale reste possible quand le serveur ne répond pas.
 *
 * L'édition Organization ne proposait aucun modèle local : son « repli local »
 * n'avait rien pour transcrire. Une fois le membre connecté, Nova prépare donc
 * un modèle en arrière-plan, sans écran et sans rien demander.
 */
test.describe("local dictation stays available without the server", () => {
  const models = [
    {
      id: "english-first",
      name: "English first",
      source: { HuggingFace: {} },
      is_downloaded: false,
      is_recommended: true,
      is_custom: false,
      supported_languages: ["en"],
    },
    {
      id: "multilingual",
      name: "Multilingual",
      source: { HuggingFace: {} },
      is_downloaded: false,
      is_recommended: true,
      is_custom: false,
      supported_languages: ["en", "fr", "de"],
    },
  ];

  const preparedModel = (page: import("@playwright/test").Page) =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("nova.test.localFallback") ?? "null"),
    );

  test("a signed-in member gets a local model prepared in the background", async ({
    page,
  }) => {
    await mockTauri(page, {
      session: {
        server_url: "https://nova.example.test",
        email: "member@example.test",
      },
      config: organization,
      onboardingCompleted: true,
      language: "fr",
      models,
    });
    await page.goto("/");

    await expect
      .poll(() => preparedModel(page))
      // La langue voyage avec le modèle : le poste vérifie que celui qu'il
      // a déjà la parle, et le remplace sinon.
      .toEqual({ modelId: "multilingual", language: "fr" });
  });

  test("nothing is downloaded before the member signs in", async ({ page }) => {
    await mockTauri(page, {
      config: null,
      serverConfig: null,
      onboardingCompleted: false,
      models,
    });
    await page.goto("/");

    await expect(
      page.getByRole("heading", { name: "Connect to your organization" }),
    ).toBeVisible();
    await page.waitForTimeout(1500);
    expect(await preparedModel(page)).toBeNull();
  });
});

/**
 * Un membre suspendu n'a plus accès à rien.
 *
 * `/api/me` répond 403 quand l'administrateur — ou l'annuaire, au départ d'une
 * personne — suspend un compte. Le poste montre alors un écran bloquant, sans
 * repli Personal ; rien n'est supprimé, et l'accès revient de lui-même dès que
 * le compte est réactivé. Un serveur injoignable, lui, ne suspend personne.
 */
test.describe("a suspended member has no access at all", () => {
  const signedIn = {
    session: {
      server_url: "https://nova.example.test",
      email: "member@example.test",
    },
    config: organization,
    onboardingCompleted: true,
  };

  const suspendedFlag = (page: import("@playwright/test").Page) =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("nova.test.suspended") ?? "null"),
    );

  test("a 403 from the organization blocks the whole app", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("nova.test.meStatus", "403");
    });
    await mockTauri(page, signedIn);
    await page.goto("/");

    await expect.poll(() => suspendedFlag(page)).toEqual({ suspended: true });
    await expect(
      page.getByRole("heading", { name: "Your access has been suspended" }),
    ).toBeVisible();
    await expect(
      page.getByText("Contact your administrator", { exact: false }).first(),
    ).toBeVisible();
    // Ni tableau de bord, ni repli Personal derrière l'écran.
    await expect(
      page.getByRole("heading", { name: "Dictating on this computer" }),
    ).toHaveCount(0);
    await expect(page.getByRole("navigation")).toHaveCount(0);
  });

  test("access comes back by itself once the member is reactivated", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem("nova.test.meStatusSeeded")) return;
      sessionStorage.setItem("nova.test.meStatusSeeded", "1");
      localStorage.setItem("nova.test.meStatus", "403");
    });
    await mockTauri(page, signedIn);
    await page.goto("/");
    await expect.poll(() => suspendedFlag(page)).toEqual({ suspended: true });

    // L'administrateur réactive le compte ; le membre revient sur Nova.
    await page.evaluate(() => {
      localStorage.setItem("nova.test.meStatus", "ok");
      window.dispatchEvent(new Event("focus"));
    });

    await expect.poll(() => suspendedFlag(page)).toEqual({ suspended: false });
    await expect(
      page.getByText("Organization access restored").first(),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Your access has been suspended" }),
    ).toHaveCount(0);
  });

  test("a member the server still recognises is never marked suspended", async ({
    page,
  }) => {
    await mockTauri(page, signedIn);
    await page.goto("/");

    await expect.poll(() => suspendedFlag(page)).toEqual({ suspended: false });
    await expect(
      page.getByRole("heading", { name: "Your access has been suspended" }),
    ).toHaveCount(0);
  });
});

/**
 * Une session révoquée ne ferme plus Nova.
 *
 * Un poste déjà configuré dont la session a expiré, ou a été révoquée,
 * démarrait sur l'écran de connexion, étape obligatoire : plus aucune dictée
 * avant de s'être reconnecté. Il démarre désormais en Personal, dit qu'il est
 * déconnecté, et laisse se reconnecter depuis les réglages.
 */
test.describe("a member signed out of the organization keeps using Nova", () => {
  test("a configured workstation without a session starts in Personal, not on a sign-in wall", async ({
    page,
  }) => {
    await mockTauri(page, {
      session: null,
      config: organization,
      onboardingCompleted: true,
    });
    await page.goto("/");

    await expect(
      page.getByRole("heading", { name: "Signed out of your organization" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Connect to your organization" }),
    ).toHaveCount(0);

    // La reconnexion reste à portée : réglages, puis le même parcours.
    await page.getByRole("button", { name: "Open settings" }).click();
    await page.getByRole("button", { name: "Connect organization" }).click();
    await expect(
      page.getByRole("heading", { name: "Connect to your organization" }),
    ).toBeVisible();
  });

  test("a first launch still starts with the organization sign-in", async ({
    page,
  }) => {
    await mockTauri(page, {
      session: null,
      config: organization,
      onboardingCompleted: false,
    });
    await page.goto("/");

    await expect(
      page.getByRole("heading", { name: "Connect to your organization" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Signed out of your organization" }),
    ).toHaveCount(0);
  });
});

/**
 * La DSI peut interdire le repli Personal.
 *
 * Avec `PersonalFallback = 0` dans la stratégie machine, un poste dont la
 * session a été révoquée ne continue pas en Personal : la connexion à
 * l'organisation s'impose de nouveau, comme avant le repli.
 */
test.describe("IT can forbid the Personal fallback", () => {
  test("with the fallback forbidden, a signed-out workstation must sign in again", async ({
    page,
  }) => {
    await mockTauri(page, {
      session: null,
      config: organization,
      onboardingCompleted: true,
      deployment: {
        managed: false,
        organization_id: null,
        control_plane_origin: null,
        error: null,
        personal_fallback_allowed: false,
      },
    });
    await page.goto("/");

    await expect(
      page.getByRole("heading", { name: "Connect to your organization" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Signed out of your organization" }),
    ).toHaveCount(0);
  });
});

/**
 * La surface parle du serveur actuellement saisi, et de lui seul.
 *
 * Ce qu'un serveur a annoncé — sa nature, son nom, ses méthodes — ne vaut que
 * pour son adresse. Changer d'adresse, l'effacer ou tomber sur un hôte muet ne
 * doit laisser à l'écran aucun reste de la réponse précédente, et un serveur
 * qui ne répond pas ne doit jamais faire demander une adresse e-mail.
 */
test.describe("the surface follows the server it is talking to", () => {
  const school = {
    server_url: "https://nova.school.test",
    organization_type: "education",
    organization: {
      id: "example-school",
      name: "Example Engineering School",
      shortName: "EES",
      managed: true,
    },
    auth_methods: ["email_code"],
  };

  const serverConfigFetches = (page: import("@playwright/test").Page) =>
    page.evaluate(() =>
      Number(localStorage.getItem("nova.test.serverConfigFetches") ?? "0"),
    );

  test("leaving a campus server drops its wording and its name", async ({
    page,
  }) => {
    await mockTauri(page, {
      config: null,
      onboardingCompleted: false,
      serverConfigs: {
        "https://nova.school.test": school,
        "https://offline.example.test": null,
      },
    });
    await page.goto("/");
    await page
      .getByRole("button", { name: /advanced options/i })
      .click()
      .catch(() => {});

    await page
      .getByLabel("Organization server")
      .fill("https://nova.school.test");
    await expect(page.getByLabel("Your institution's server")).toBeVisible();

    // Un hôte qui ne répond pas n'a rien annoncé : l'écran redevient neutre.
    await page
      .getByLabel("Your institution's server")
      .fill("https://offline.example.test");
    await expect(
      page.getByRole("heading", { name: "Connect to your organization" }),
    ).toBeVisible();
    await expect(page.getByLabel("Organization server")).toHaveValue(
      "https://offline.example.test",
    );
    await expect(page.locator("body")).not.toContainText(
      /Nova Campus|Join your campus|School email|Campus server|institution/i,
    );
    await expect(page.locator("body")).not.toContainText("EES");

    // Effacer l'adresse ne laisse pas davantage de trace de l'établissement.
    await page
      .getByLabel("Organization server")
      .fill("https://nova.school.test");
    await expect(page.getByLabel("Your institution's server")).toBeVisible();
    await page.getByLabel("Your institution's server").fill("");
    await expect(
      page.getByRole("heading", { name: "Connect to your organization" }),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText("EES");
  });

  test("a server that does not answer is reported instead of asking for an email", async ({
    page,
  }) => {
    await mockTauri(page, {
      config: null,
      onboardingCompleted: false,
      serverConfigs: { "https://offline.example.test": null },
    });
    await page.goto("/");
    await page
      .getByRole("button", { name: /advanced options/i })
      .click()
      .catch(() => {});

    const server = page.getByLabel("Organization server");
    await server.fill("https://offline.example.test");

    await expect(page.getByRole("alert")).toContainText(
      "Could not reach the server",
    );
    await expect(page.locator('input[type="email"]')).toHaveCount(0);
    // L'adresse reste corrigeable sur place.
    await expect(server).toBeEditable();
  });

  test("a managed install whose server does not answer offers a retry, never an email field", async ({
    page,
  }) => {
    await mockTauri(page, {
      config: null,
      onboardingCompleted: false,
      deployment: {
        managed: true,
        organization_id: "acme",
        control_plane_origin: "https://api.novaspeak.app",
        error: null,
      },
      discovery: {
        organization: "acme",
        display_name: "Acme",
        service_endpoint: "https://nova.acme.example",
        deployment_mode: "dedicated",
        contract_version: 1,
      },
      serverConfigs: { "https://nova.acme.example": null },
    });
    await page.goto("/");

    await expect(page.getByRole("alert")).toContainText(
      "Could not reach the server",
    );
    await expect(page.locator('input[type="email"]')).toHaveCount(0);
    await expect(page.locator('input[type="url"]')).toHaveCount(0);

    const retry = page.getByRole("button", { name: "Try again" });
    await expect(retry).toBeEnabled();
    const before = await serverConfigFetches(page);
    await retry.click();
    await expect.poll(() => serverConfigFetches(page)).toBeGreaterThan(before);
  });

  test("a server that answers without auth_methods keeps the email code path", async ({
    page,
  }) => {
    // Garde-fou : un serveur plus ancien n'annonce aucune méthode, et ses
    // membres doivent toujours pouvoir se connecter par code.
    const { auth_methods: _omitted, ...legacy } = school;
    await mockTauri(page, {
      config: null,
      onboardingCompleted: false,
      serverConfigs: {
        "https://nova.legacy.test": {
          ...legacy,
          server_url: "https://nova.legacy.test",
        },
      },
    });
    await page.goto("/");
    await page
      .getByRole("button", { name: /advanced options/i })
      .click()
      .catch(() => {});
    await page
      .getByLabel("Organization server")
      .fill("https://nova.legacy.test");

    await expect(
      page.getByRole("textbox", { name: "School email" }),
    ).toBeVisible();
  });
});

/**
 * Chaque organisation lit ses propres mots.
 *
 * La page Organisation, sa confirmation de déconnexion et ses capacités
 * parlaient d'« établissement » et de « Nova Campus » à toutes les
 * organisations. Une entreprise lit désormais un vocabulaire neutre ; une école,
 * annoncée comme telle par son serveur, garde le sien.
 */
test.describe("each organization reads its own words", () => {
  const signedIn = (config: Record<string, unknown>) => ({
    session: {
      server_url: "https://nova.example.test",
      email: "member@example.test",
    },
    config,
    onboardingCompleted: true,
  });

  test("a company never reads institution or Nova Campus on its organization page", async ({
    page,
  }) => {
    await mockTauri(page, signedIn(organization));
    await page.goto("/");

    await page.getByRole("button", { name: /Example Company/ }).click();
    await page
      .getByRole("main")
      .getByRole("button", { name: /Example Company/ })
      .click();
    await expect(
      page.getByText("What your organization provides"),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText(
      /institution|Nova Campus|Campus connected|school/i,
    );
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(
      page.getByText("Sign out of your organization?"),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Nova Campus");
  });

  test("a school announced by its server keeps its campus wording", async ({
    page,
  }) => {
    await mockTauri(
      page,
      signedIn({
        ...organization,
        organization_type: "education",
        organization: { id: "school", name: "Example School", managed: true },
      }),
    );
    await page.goto("/");

    await page.getByRole("button", { name: /Example School/ }).click();
    await page
      .getByRole("main")
      .getByRole("button", { name: /Example School/ })
      .click();
    await expect(
      page.getByText("What your institution provides"),
    ).toBeVisible();
  });
});
