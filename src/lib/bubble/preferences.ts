/**
 * Préférences de la bulle, propres à ce poste : l'application choisie pour
 * chaque usage, celles où l'élève s'est connecté, et les actions choisies
 * (comptées ici, jamais envoyées). Les fenêtres de Nova partagent ce
 * stockage ; s'il est indisponible, la bulle garde ses choix par défaut.
 */
export const BUBBLE_STORAGE_KEY = "nova.bubble";

/** Les usages pour lesquels l'élève choisit une application. */
export type ChosenGroup = "ai" | "translate" | "notes" | "agenda";
export const CHOSEN_GROUPS: ChosenGroup[] = [
  "ai",
  "translate",
  "notes",
  "agenda",
];

export interface BubblePreferences {
  /**
   * L'application de chaque usage. Par défaut, une application où le texte
   * arrive tout seul (décision de Sash, 23/12), puis celles du compte Microsoft
   * de l'école.
   */
  apps: Record<ChosenGroup, string>;
  /** Les applications où l'élève dit s'être connecté. */
  connected: string[];
  /** Les applications coupées dans la page Applications : la bulle les tait. */
  hidden: string[];
  habits: Record<string, number>;
}

export const DEFAULT_APPS: Record<ChosenGroup, string> = {
  ai: "lechat",
  translate: "deepl",
  notes: "onenote",
  agenda: "outlook-calendar",
};

export function loadBubblePreferences(): BubblePreferences {
  try {
    const raw = JSON.parse(localStorage.getItem(BUBBLE_STORAGE_KEY) ?? "{}");
    return {
      // `ai` seul : le format d'avant le 24/10 au soir.
      apps: {
        ...DEFAULT_APPS,
        ...(typeof raw.ai === "string" ? { ai: raw.ai } : {}),
        ...raw.apps,
        // Copilot, ancien choix par défaut, était enregistré sans être choisi.
        ...(raw.version !== 2 && raw.apps?.ai === "copilot"
          ? { ai: DEFAULT_APPS.ai }
          : {}),
      },
      connected: Array.isArray(raw.connected) ? raw.connected : [],
      hidden: Array.isArray(raw.hidden) ? raw.hidden : [],
      habits: raw.habits && typeof raw.habits === "object" ? raw.habits : {},
    };
  } catch {
    return { apps: { ...DEFAULT_APPS }, connected: [], hidden: [], habits: {} };
  }
}

export function saveBubblePreferences(preferences: BubblePreferences): void {
  try {
    localStorage.setItem(
      BUBBLE_STORAGE_KEY,
      JSON.stringify({ ...preferences, version: 2 }),
    );
  } catch {
    // Stockage indisponible : le choix vaut pour cette fois.
  }
}

export function countHabit(id: string): void {
  const preferences = loadBubblePreferences();
  preferences.habits[id] = (preferences.habits[id] ?? 0) + 1;
  saveBubblePreferences(preferences);
}
