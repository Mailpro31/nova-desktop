import { useEffect, useState } from "react";

import { commands, type AppChoice } from "@/bindings";
import { connectionById } from "@/lib/bubble/connections";

/** Les sites connus d'avance : l'adresse où chacun s'ouvre vraiment. */
const SITES: Record<string, string> = {
  chatgpt: "chatgpt.com",
  claude: "claude.ai",
  copilot: "copilot.cloud.microsoft",
  gemini: "gemini.google.com",
  lechat: "chat.mistral.ai",
  perplexity: "perplexity.ai",
  deepl: "deepl.com",
  gmail: "mail.google.com",
  "google-docs": "docs.google.com",
  keep: "keep.google.com",
  notion: "app.notion.com",
  onenote: "onenote.cloud.microsoft",
  word: "word.cloud.microsoft",
  teams: "teams.cloud.microsoft",
  whatsapp: "web.whatsapp.com",
  discord: "discord.com",
  quizlet: "quizlet.com",
};

export const KNOWN_SITES: AppChoice[] = Object.entries(SITES).map(
  ([id, host]) => {
    const { name, logo } = connectionById(id)!;
    return { id: `https://${host}`, name, icon: logo, open: false };
  },
);

export const isSite = (id: string) => id.startsWith("https://");

/**
 * Le repère d'une adresse saisie ou collée : `https://` et l'hôte, rien
 * d'autre. Même règle que `host_of` (app_catalog.rs).
 */
export function siteOf(text: string): string | null {
  const address = text.trim().replace(/^https?:\/\//i, "");
  if (address.includes("://")) return null;
  const host = address
    .split(/[/?#]/)[0]
    .split("@")
    .pop()!
    .split(":")[0]
    .toLowerCase()
    .replace(/^www\./, "");
  return /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+$/u.test(host) &&
    !host.endsWith(".exe")
    ? `https://${host}`
    : null;
}

/** Le nom à afficher pour un repère, connu ou non. */
export function nameOfApp(id: string, choices: AppChoice[]): string {
  const known = [...choices, ...KNOWN_SITES].find(
    (choice) => choice.id.toLowerCase() === id.toLowerCase(),
  );
  return known?.name ?? id.replace(/^https:\/\//, "").replace(/\.exe$/i, "");
}

// Les images prennent quelques secondes : lues une fois par session.
const icons = new Map<string, string>();
let lastChoices: AppChoice[] = [];

const withIcons = (choices: AppChoice[]) =>
  choices.map((choice) => ({
    ...choice,
    icon: choice.icon ?? icons.get(choice.id) ?? null,
  }));

/** Les applications du poste : les noms d'abord, les images ensuite. */
export function useAppChoices(wanted = true): AppChoice[] {
  const [choices, setChoices] = useState(lastChoices);
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    const show = (next: AppChoice[]) => {
      for (const { id, icon } of next) if (icon) icons.set(id, icon);
      lastChoices = withIcons(next);
      if (alive) setChoices(lastChoices);
    };
    void (async () => {
      show(await commands.listAppChoices(false));
      if (alive && icons.size === 0) show(await commands.listAppChoices(true));
    })().catch((error) => console.error("App list failed:", error));
    return () => {
      alive = false;
    };
  }, [wanted]);
  return choices;
}
