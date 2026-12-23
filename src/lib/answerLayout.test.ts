import { describe, expect, test } from "bun:test";

import { boldTerms, displayMarkdown, spokenText } from "./answerLayout";

describe("mise en page des réponses", () => {
  test("le mot expliqué passe en gras, en français et en anglais", () => {
    expect(
      boldTerms(
        "Poussée : force qui pousse\r\n- Débit massique : masse par seconde\nthrust: a push",
      ),
    ).toBe(
      "**Poussée** : force qui pousse\n- **Débit massique** : masse par seconde\n**thrust**: a push",
    );
  });

  test("un gras déjà posé, une phrase ou une heure restent tels quels", () => {
    for (const text of [
      "- **Poussée** : force\n- **Débit** : masse",
      "Il faut retenir une chose : la vitesse compte.",
      "Rendez-vous à 14:30\nSalle B204",
      "Le professeur a dit hier à toute la classe : révisez\nLe délégué a répondu tout de suite au professeur : oui",
    ])
      expect(boldTerms(text)).toBe(text);
  });

  test("chaque ligne reste sur sa ligne, une liste reste une liste", () => {
    expect(displayMarkdown("un\ndeux")).toBe("un\n\ndeux");
    expect(displayMarkdown("- a\n- b\nfin")).toBe("- a\n- b\n\nfin");
    expect(displayMarkdown("• a\n• b")).toBe("- a\n- b");
  });

  test("une formule n'est pas prise pour de la mise en forme", () => {
    expect(displayMarkdown("F = m*a*b et x<y, **gras**")).toBe(
      "F = m\\*a\\*b et x\\<y, **gras**",
    );
  });

  test("la voix ne lit pas les marques", () => {
    expect(spokenText("## Titre\n- **Poussée** : force")).toBe(
      "Titre\nPoussée : force",
    );
  });
});
