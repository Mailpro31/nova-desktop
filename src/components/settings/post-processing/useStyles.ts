import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { LLMPrompt } from "@/bindings";
import { useSettings } from "@/hooks/useSettings";
import {
  BUILTIN_STYLE_IDS,
  pickableStyles,
  STYLE_ORDER,
} from "@/lib/builtinStyles";
import { disabledStyleSet } from "@/lib/organization/disabledStyles";
import { useOrganizationStore } from "@/stores/organizationStore";

export interface StyleItem {
  id: string;
  name: string;
  description: string;
  kind: "builtin" | "organization" | "personal";
  /** Absente pour un Style publié : sa consigne reste au serveur. */
  prompt?: string;
  /** Désactivé par l'organisation : affiché, jamais choisi ni appliqué. */
  disabledByOrganization: boolean;
}

/** Les Styles que l'on peut choisir, et celui qui l'est. */
export function useStyles() {
  const { t } = useTranslation();
  const { getSetting, updateSetting } = useSettings();
  const prompts = getSetting("post_process_prompts") as LLMPrompt[] | undefined;
  const activeId = getSetting("post_process_selected_prompt_id") ?? "auto";

  // Publiés par l'organisation : ils ne s'écrivent pas dans les réglages, ne
  // s'y modifient pas, et disparaissent avec la session.
  const published = useOrganizationStore(
    (state) => state.organizationCatalog?.styles,
  );
  const disabledIds = useOrganizationStore(
    (state) => state.serverIdentity?.disabledStyleIds,
  );

  const styles = useMemo<StyleItem[]>(() => {
    const disabled = disabledStyleSet(disabledIds);
    const own = pickableStyles(prompts ?? []).map((prompt): StyleItem => {
      const builtin = BUILTIN_STYLE_IDS.includes(prompt.id);
      return {
        id: prompt.id,
        name: prompt.name,
        description: builtin
          ? t(`organization.styles.descriptions.${prompt.id}`, "")
          : "",
        kind: builtin ? "builtin" : "personal",
        prompt: prompt.prompt,
        disabledByOrganization: disabled.has(prompt.id),
      };
    });
    return [
      ...own
        .filter((style) => style.kind === "builtin")
        .sort((a, b) => STYLE_ORDER.indexOf(a.id) - STYLE_ORDER.indexOf(b.id)),
      ...(published ?? []).map(
        (style): StyleItem => ({
          id: style.id,
          name: style.name,
          description: t("styles.organizationManaged"),
          kind: "organization",
          disabledByOrganization: disabled.has(style.id),
        }),
      ),
      ...own.filter((style) => style.kind === "personal"),
    ];
  }, [prompts, published, disabledIds, t]);

  const select = (id: string) => {
    void updateSetting("post_process_selected_prompt_id", id).catch(() => {
      toast.error(t("styles.error.save"));
    });
  };

  return { styles, activeId, select };
}
