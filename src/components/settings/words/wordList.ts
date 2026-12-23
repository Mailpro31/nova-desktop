import type {
  OrganizationApi,
  OrganizationVocabularyResponse,
} from "@/lib/organizationApi";
import { snippetWays } from "./snippets";

export type WordKind = "word" | "snippet";

/** Une ligne de « Mes mots » : ce qu'on dit, et ce que Nova écrit. */
export interface Word {
  kind: WordKind;
  key: string;
  ways: string[];
  text: string;
  /** Les entrées du serveur que cette ligne rassemble. */
  entries: { id: number; term: string }[];
  /** Appris d'une correction, jamais tapé à la main. */
  learned: boolean;
}

/** Les termes qui donnent le même texte tiennent sur une seule ligne. */
export function groupWords(vocabulary: OrganizationVocabularyResponse): Word[] {
  const byText = new Map<string, Word>();
  for (const { id, term, replacement, source } of vocabulary.personal) {
    const text = replacement || term;
    const learned = source === "learned";
    const known = byText.get(text);
    if (known) {
      known.ways.push(term);
      known.entries.push({ id, term });
      known.learned &&= learned;
    } else {
      byText.set(text, {
        kind: "word",
        key: `word-${text}`,
        ways: [term],
        text,
        entries: [{ id, term }],
        learned,
      });
    }
  }
  const snippets = vocabulary.snippets.map(
    ({ id, trigger, content }): Word => ({
      kind: "snippet",
      key: `snippet-${id}`,
      ways: snippetWays(trigger),
      text: content,
      entries: [{ id, term: trigger }],
      learned: false,
    }),
  );
  return [...byText.values(), ...snippets];
}

type Api = Pick<
  OrganizationApi,
  | "addDictionaryEntry"
  | "deleteDictionaryEntry"
  | "addSnippet"
  | "deleteSnippet"
>;

/**
 * Crée (`before` nul), modifie, ou supprime (`next` nul) une ligne.
 *
 * Le serveur ne modifie pas une entrée dont le terme change : on ajoute
 * d'abord, on retire l'ancienne ensuite. Une coupure laisse un doublon, jamais
 * un mot perdu.
 */
export async function saveWord(
  api: Api,
  before: Word | null,
  next: Pick<Word, "kind" | "ways" | "text"> | null,
): Promise<void> {
  const kept = new Set<string>();
  if (next?.kind === "snippet") {
    const same = next.ways.join("|") === before?.ways.join("|");
    const trigger = same ? before!.entries[0].term : next.ways.join(" | ");
    await api.addSnippet(trigger, next.text);
    kept.add(trigger);
  } else if (next) {
    for (const way of next.ways) {
      const unchanged =
        before?.text === next.text && before.ways.includes(way);
      if (!unchanged) await api.addDictionaryEntry(way, next.text);
      kept.add(way);
    }
  }
  for (const { id, term } of before?.entries ?? []) {
    if (kept.has(term)) continue;
    if (before!.kind === "snippet") await api.deleteSnippet(id);
    else await api.deleteDictionaryEntry(id);
  }
}
