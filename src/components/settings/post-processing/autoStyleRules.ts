import { invoke } from "@tauri-apps/api/core";
import { useMemo } from "react";
import { useSettings } from "@/hooks/useSettings";

/** « Dans cette application, utiliser ce Style. » */
export interface AutoStyleRule {
  application: string;
  style: string;
}

/** La forme du poste : un Style, et ses applications. */
export function groupRules(rules: AutoStyleRule[]): Record<string, string[]> {
  const grouped: Record<string, string[]> = {};
  for (const { application, style } of rules) {
    const name = application.trim();
    if (name && style) (grouped[style] ??= []).push(name);
  }
  return grouped;
}

/** Les règles par application, et celles que Nova ne regarde jamais. */
export function useAutoStyleRules() {
  const { settings, refreshSettings } = useSettings();
  // Champs absents des types générés : lecture souple.
  const stored = settings as unknown as {
    auto_style_blocklist?: string[];
    auto_style_rules?: Record<string, string[]>;
  } | null;
  const blocklist = stored?.auto_style_blocklist ?? [];
  const byStyle = stored?.auto_style_rules;
  const rules = useMemo<AutoStyleRule[]>(
    () =>
      Object.entries(byStyle ?? {}).flatMap(([style, names]) =>
        (names ?? []).map((application) => ({ application, style })),
      ),
    [byStyle],
  );

  const save = async (nextRules: AutoStyleRule[], nextBlocklist: string[]) => {
    await invoke("update_auto_style_config", {
      rules: groupRules(nextRules),
      blocklist: nextBlocklist,
    });
    await refreshSettings();
  };

  return { rules, blocklist, save };
}
