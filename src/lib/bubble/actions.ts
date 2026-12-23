import type { IconType } from "@/components/icons/iconsax";
import {
  BookA,
  Feather,
  GraduationCap,
  Languages,
  ListCollapse,
  MessageCircleQuestion,
  SpellCheck,
} from "@/components/icons/iconsax";

import {
  NOVA_COMMAND_SKILLS,
  targetLanguageName,
} from "@/lib/commands/catalog";
import { speechLanguage } from "@/lib/speech";
import type { NovaActionId } from "./suggest";

/**
 * La langue vers laquelle traduire : celle de Nova, sauf pour un texte déjà
 * dans cette langue (un cours en français se traduit en anglais).
 */
export function translationTarget(uiLanguage: string, text: string): string {
  const ui = uiLanguage.split("-")[0];
  if (speechLanguage(text, "") !== ui) return ui;
  return ui === "en" ? "fr" : "en";
}

export interface NovaAction {
  icon: IconType;
  labelKey: string;
  /** Le résultat réécrit la sélection : « Remplacer » a un sens. */
  rewrites: boolean;
  instruction: (uiLanguage: string, text: string) => string;
}

const skill = (id: string) => NOVA_COMMAND_SKILLS.find((s) => s.id === id)!;
const fromSkill = (id: string) => (uiLanguage: string, text: string) =>
  skill(id).instruction(targetLanguageName(uiLanguage), text);

export const translateInstruction = (code: string, text: string) =>
  skill("translate").instruction(targetLanguageName(code), text);

/**
 * Les actions que Nova fait lui-même, par le serveur de l'école : la réponse
 * s'affiche dans la bulle. Les quatre premières reprennent les consignes
 * mesurées des Nova Commands ; les trois autres sont propres à la bulle.
 */
export const NOVA_ACTION_DEFS: Record<NovaActionId, NovaAction> = {
  explain: {
    icon: MessageCircleQuestion,
    labelKey: "bubble.action.explain",
    rewrites: false,
    instruction: fromSkill("explain"),
  },
  summarize: {
    icon: ListCollapse,
    labelKey: "bubble.action.summarize",
    rewrites: false,
    instruction: fromSkill("summarize"),
  },
  simplify: {
    icon: Feather,
    labelKey: "bubble.action.simplify",
    rewrites: true,
    instruction: () =>
      "Rewrite the following text in easy-to-read language: short sentences, everyday words, one idea per sentence, one sentence per line. Keep every fact, number and name. Answer in the same language as the text. Return only the rewritten text.",
  },
  words: {
    icon: BookA,
    labelKey: "bubble.action.words",
    rewrites: false,
    instruction: () =>
      "List the difficult or technical words of the following text, at most 8, one per line, written exactly like this: - **word** : its meaning in a few everyday words. Answer in the same language as the text. Return only the list.",
  },
  improve: {
    icon: SpellCheck,
    labelKey: "bubble.action.improve",
    rewrites: true,
    instruction: fromSkill("improve"),
  },
  translate: {
    icon: Languages,
    labelKey: "bubble.action.translate",
    rewrites: true,
    instruction: (uiLanguage, text) =>
      translateInstruction(translationTarget(uiLanguage, text), text),
  },
  quiz: {
    icon: GraduationCap,
    labelKey: "bubble.action.quiz",
    rewrites: false,
    instruction: () =>
      "Write 3 short questions that check whether a student understood the following text. Write each question in **bold** on its own line, its answer on the next line, then an empty line. Do not number or label them. Answer in the same language as the text. Return only the questions and answers.",
  },
};
