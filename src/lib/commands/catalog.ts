import type { IconType } from "@/components/icons/iconsax";
import {
  Languages,
  ListCollapse,
  MessageCircleQuestion,
  Sparkles,
  WandSparkles,
} from "@/components/icons/iconsax";

/**
 * Catalogue des AI Skills — les actions que Nova exécute sur du contenu
 * sélectionné.
 *
 * # Un Skill n'est pas un Style
 *
 * * **Style** : la manière dont Nova reformule une dictée. L'utilisateur en
 *   choisit un, puis parle.
 * * **Skill** : une action explicite déclenchée sur un texte déjà écrit,
 *   n'importe où dans le système.
 *
 * Les deux ont longtemps été confondus dans ce produit — les Styles étaient
 * projetés en « Skills » faute de moteur d'action. Ce moteur existe désormais
 * (`nova_commands.rs` + `/api/command`) ; la projection a été supprimée.
 *
 * # Source unique
 *
 * Nom, description, icône et comportement vivent ici, et nulle part ailleurs.
 * La page AI Skills et la palette lisent toutes deux ce module : une action
 * ajoutée y apparaît des deux côtés sans toucher à un seul composant.
 */

/** Mode de restitution. Pendant la phase expérimentale, tout passe par l'aperçu. */
export type CommandOutputMode = "preview";

/**
 * Provenance d'un Skill.
 *
 * Seul `builtin` existe aujourd'hui. `campus` (distribué par l'établissement)
 * et `personal` (créé par l'utilisateur) sont prévus par le type mais ne sont
 * ni produits ni affichés : le serveur ne distribue aucun Skill, et aucun
 * éditeur n'existe.
 */
export type CommandSource = "builtin" | "campus" | "personal";

/**
 * Disponibilité réelle. `experimental` tant que la couche native n'a pas été
 * validée sur applications Windows ; `unavailable` servira aux Skills dont un
 * prérequis manque (droit, palier, capacité serveur).
 */
export type CommandAvailability = "available" | "experimental" | "unavailable";

/**
 * Regroupement d'affichage. Une seule catégorie existe : en inventer d'autres
 * pour cinq entrées produirait des sections d'un élément.
 */
export type CommandCategory = "essentials";

/**
 * Ce qui suffit à *présenter* un Skill. `ASK_NOVA` s'y conforme sans être
 * exécutable d'un clic : la page et la palette peuvent donc l'afficher avec la
 * même ligne que les autres, sans conversion de type.
 */
export interface NovaCommandSkillInfo {
  id: string;
  nameKey: string;
  descriptionKey: string;
  icon: IconType;
  category: CommandCategory;
  source: CommandSource;
  availability: CommandAvailability;
  /** Toutes le requièrent aujourd'hui ; le champ existe pour ne pas le supposer. */
  requiresSelection: boolean;
  outputMode: CommandOutputMode;
  /**
   * L'aperçu montre-t-il l'original à côté du résultat ?
   *
   * Utile quand le résultat est une réécriture du même texte — on compare.
   * Inutile quand c'est un texte nouveau : une explication ne se compare pas à
   * ce qui l'a provoquée, et la colonne d'origine ne ferait qu'encombrer.
   */
  showsOriginal: boolean;
}

/** Un Skill exécutable : il porte en plus la consigne envoyée au serveur. */
export interface NovaCommandSkill extends NovaCommandSkillInfo {
  /**
   * Paramétrée par la langue d'interface pour la traduction, et par le texte
   * sélectionné pour Améliorer, dont la consigne suit la langue du texte.
   */
  instruction: (targetLanguage: string, text?: string) => string;
}

const COMMON = {
  category: "essentials",
  source: "builtin",
  availability: "experimental",
  requiresSelection: true,
  outputMode: "preview",
} as const;

export const NOVA_COMMAND_SKILLS: NovaCommandSkill[] = [
  {
    ...COMMON,
    id: "explain",
    nameKey: "novaCommands.skill.explain.name",
    descriptionKey: "novaCommands.skill.explain.description",
    icon: MessageCircleQuestion,
    showsOriginal: false,
    // « Explain clearly » suffisait à un gros modèle ; un modèle de quelques
    // milliards de paramètres se contentait de reformuler le texte. Dire ce
    // qu'une explication contient — l'idée, puis les termes techniques — et
    // qu'une paraphrase n'en est pas une le fait vraiment expliquer.
    instruction: () =>
      "Explain what the following text means to someone who is not a specialist: give its main idea in plain words, in one or two short sentences, then define each technical term it uses, one per line, written exactly like this: - **term** : meaning. Do not simply rephrase it. Answer in the same language as the text. Return only the explanation.",
  },
  {
    ...COMMON,
    id: "summarize",
    nameKey: "novaCommands.skill.summarize.name",
    descriptionKey: "novaCommands.skill.summarize.description",
    icon: ListCollapse,
    showsOriginal: false,
    // Sans longueur visée, le « résumé » d'un cours de 831 caractères en
    // faisait 752 : une paraphrase. Au plus un tiers, et il en fait 338.
    instruction: () =>
      "Summarize the following text in a few short bullet points, one idea per line, at most a third of its length, keeping only the essential points. Put the key words in **bold**. Answer in the same language as the text. Return only the summary.",
  },
  {
    ...COMMON,
    id: "improve",
    nameKey: "novaCommands.skill.improve.name",
    descriptionKey: "novaCommands.skill.improve.description",
    icon: WandSparkles,
    showsOriginal: true,
    // « Improve the wording » laissait le petit modèle du serveur tout
    // réécrire : banc du RTX du 06/10, un message d'élève y perdait sa moitié,
    // changeait de destinataire (« quelqu'un » → « vous ») et voyait « 18 h »
    // devenir « minuit ». Une correction minimale, elle, passait. Pour un élève
    // dys, c'est aussi ce qu'il attend : ses mots, sans les fautes.
    //
    // Sur un texte français, la consigne anglaise détaillée a encore donné
    // « je m'oublie » et « quelqu'un » → « on » (RTX, 6112404), alors que la
    // consigne courte en français « Corrige seulement l'orthographe, ne change
    // rien d'autre » corrigeait juste, deux fois sur deux. Le petit modèle
    // tient mieux une consigne dans la langue du texte.
    instruction: (_targetLanguage, text = "") =>
      looksFrench(text)
        ? "Corrige seulement l'orthographe, la grammaire et la ponctuation de ce texte, et ne change rien d'autre : garde chaque mot bien écrit, dans le même ordre, et la même personne. Renvoie seulement le texte corrigé."
        : "Correct the spelling, grammar and punctuation of the following text. Keep every word that is correctly spelled, in the same order; do not add, remove or reword ideas, and keep who the text is addressed to. Keep the same language. Return only the corrected text.",
  },
  {
    ...COMMON,
    id: "translate",
    nameKey: "novaCommands.skill.translate.name",
    descriptionKey: "novaCommands.skill.translate.description",
    icon: Languages,
    showsOriginal: true,
    instruction: (targetLanguage) =>
      `Translate the following text into ${targetLanguage}. Return only the translation.`,
  },
];

export const ASK_NOVA_ID = "ask";

const FRENCH_WORDS = new Set(
  "le la les de des du un une et est que qui pour pas je ne dans sur avec ce cette mon mes vous nous il elle on au aux".split(
    " ",
  ),
);
const ENGLISH_WORDS = new Set(
  "the a an and is are of to in for not i you we this that with my on it be".split(
    " ",
  ),
);

/**
 * Le texte est-il nettement en français ? Même règle que le serveur
 * (`dictation_language`) : deux mots repères au moins, et deux fois plus que
 * d'anglais. Un texte trop court ou mêlé n'est pas jugé français.
 */
export function looksFrench(text: string): boolean {
  const words = text
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter(Boolean);
  const french = words.filter((word) => FRENCH_WORDS.has(word)).length;
  const english = words.filter((word) => ENGLISH_WORDS.has(word)).length;
  return french >= 2 && french > 2 * english;
}

/**
 * Instruction libre.
 *
 * Décrite comme un Skill pour que la page et la palette la présentent avec la
 * même grammaire, mais elle est **délibérément hors de `NOVA_COMMAND_SKILLS`** :
 * sa consigne vient de l'utilisateur, elle ne peut pas être exécutée par un
 * simple clic, et elle vient toujours après les actions prédéfinies.
 *
 * Ce n'est pas un agent conversationnel : une consigne, un texte, un résultat.
 */
export const ASK_NOVA = {
  ...COMMON,
  id: ASK_NOVA_ID,
  nameKey: "novaCommands.skill.ask.name",
  descriptionKey: "novaCommands.skill.ask.description",
  icon: Sparkles,
  showsOriginal: false,
} satisfies NovaCommandSkillInfo;

/**
 * Nom de langue en anglais, tel qu'attendu dans la consigne de traduction.
 * Repli sur l'anglais si la locale est inconnue, plutôt qu'un code brut que le
 * modèle interpréterait mal.
 */
export function targetLanguageName(locale: string): string {
  const base = locale.split("-")[0];
  return LANGUAGE_NAMES[base] ?? "English";
}

const LANGUAGE_NAMES: Record<string, string> = {
  ar: "Arabic",
  bg: "Bulgarian",
  cs: "Czech",
  de: "German",
  en: "English",
  es: "Spanish",
  fr: "French",
  he: "Hebrew",
  it: "Italian",
  ja: "Japanese",
  ko: "Korean",
  ne: "Nepali",
  nl: "Dutch",
  pl: "Polish",
  pt: "Portuguese",
  ru: "Russian",
  sv: "Swedish",
  tr: "Turkish",
  uk: "Ukrainian",
  vi: "Vietnamese",
  zh: "Chinese",
};

/** Les langues vers lesquelles Nova sait traduire (codes ISO). */
export const TRANSLATION_LANGUAGES = Object.keys(LANGUAGE_NAMES);
