/**
 * La mise en page des réponses d'IA, pour des élèves qui lisent difficilement :
 * une idée par ligne, le mot expliqué en gras. Le modèle le fait souvent, pas
 * toujours (essai de Sash, 23/12 : « Mots difficiles » en un seul bloc).
 */

const HEAD = /^((?:[-*+•–]|\d+[.)])\s+)?([^*`:\n]{2,48}?)(\s?:)\s+(?=\S)/u;

const isTerm = (line: string) => {
  const term = HEAD.exec(line)?.[2];
  return !!term && term.trim().split(/\s+/).length <= 5;
};

/** « mot : sens » devient « **mot** : sens », dès que la réponse en liste au moins deux. */
export function boldTerms(answer: string): string {
  const lines = answer.split(/\r\n?|\n/).map((line) => line.trimEnd());
  if (lines.filter(isTerm).length < 2) return lines.join("\n");
  return lines
    .map((line) => (isTerm(line) ? line.replace(HEAD, "$1**$2**$3 ") : line))
    .join("\n");
}

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;

/**
 * Le même texte pour l'affichage : Markdown recolle deux lignes séparées par un
 * simple retour, et prend « a*b*c » ou « x<y » pour de la mise en forme.
 */
export function displayMarkdown(answer: string): string {
  const lines = answer.split(/\r\n?|\n/).map((line) =>
    line
      .replace(/^(\s*)[•–]\s+/, "$1- ")
      .replace(/</g, "\\<")
      .replace(/(?<=[\p{L}\p{N})])\*(?=[\p{L}\p{N}(])/gu, "\\*"),
  );
  return lines
    .map((line, index) => {
      const next = lines[index + 1];
      const together =
        next === undefined || (LIST_ITEM.test(line) && LIST_ITEM.test(next));
      return together ? line : `${line}\n`;
    })
    .join("\n");
}

/** Sans les marques : ce que la voix lit. */
export function spokenText(answer: string): string {
  return answer
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^\s*(?:#{1,6}|[-*+•])\s+/gm, "");
}
