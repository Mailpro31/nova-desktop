import React, { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";

/**
 * Ce que l'élève peut dire, et ce que Nova écrit. Les déclencheurs sont ceux
 * de `src-tauri/src/rewrite/spoken_marks.rs` : ils se disent dans la langue
 * de la dictée, pas dans celle de l'interface.
 */
export const STUDY_MARKERS: ReadonlyArray<{ said: string; written: string }> = [
  { said: "Important", written: "⚠ Important" },
  { said: "À revoir", written: "🔁 À revoir" },
  { said: "Question", written: "❓ Question" },
  { said: "Définition", written: "📘 Définition" },
  { said: "J'ai décroché", written: "⏸ J'ai décroché" },
  { said: "Schéma à reprendre", written: "✏ Schéma à reprendre" },
];

/** Les blocs de cours ; les exemples et les exercices se numérotent seuls. */
export const COURSE_BLOCKS: ReadonlyArray<{
  said: string;
  written: string;
  numbered?: boolean;
}> = [
  { said: "Théorème", written: "📐 Théorème" },
  { said: "Propriété", written: "📐 Propriété" },
  { said: "À retenir", written: "📌 À retenir" },
  { said: "Méthode", written: "🛠 Méthode" },
  { said: "Remarque", written: "💬 Remarque" },
  { said: "Exemple", written: "🧪 Exemple", numbered: true },
  { said: "Exercice", written: "✍ Exercice", numbered: true },
  { said: "Diapo 12", written: "🖼 Diapo 12" },
  { said: "Diapo suivante", written: "🖼 Diapo 13" },
];

/** Une formule dictée, et ce que Nova écrit, par règles fixes. */
export const FORMULA_EXAMPLE = {
  said: "Formule, delta égale b au carré moins quatre a c",
  written: "🔢 Formule : Δ = b² − 4ac",
};

/** Quelques mots de maths compris dans une formule (`spoken_maths.rs`). */
export const FORMULA_WORDS: ReadonlyArray<{ said: string; written: string }> = [
  { said: "au carré", written: "²" },
  { said: "racine carrée de", written: "√" },
  { said: "fois", written: "×" },
  { said: "sur", written: "/" },
  { said: "plus ou moins", written: "±" },
  { said: "différent de", written: "≠" },
  { said: "tend vers", written: "→" },
  { said: "alpha", written: "α" },
  { said: "delta", written: "Δ" },
  { said: "pi", written: "π" },
  { said: "indice", written: "x₁" },
  { said: "mètres par seconde", written: "m/s" },
];

const NUMBERING_HINT = " 1, 2, 3…";

export const LAYOUT_COMMANDS: ReadonlyArray<string> = [
  "À la ligne",
  "Point à la ligne",
  "Nouveau paragraphe",
];

export const ENGLISH_MARKERS: ReadonlyArray<string> = [
  "Important",
  "To review",
  "Question",
  "Definition",
  "I lost track",
  "Diagram to redo",
  "Theorem",
  "Property",
  "Key point",
  "Method",
  "Example",
  "Exercise",
  "Slide",
  "Next slide",
  "New line",
  "New paragraph",
];

const Said: React.FC<{ said: string; written: string }> = ({
  said,
  written,
}) => (
  <div className="flex min-h-11 items-center justify-between gap-3 py-1.5 text-sm">
    <dt className="font-[610] text-text">« {said} »</dt>
    <dd className="text-end text-text-secondary">{written}</dd>
  </div>
);

/** « Mots repères » : ce qu'on dit, et ce que Nova écrit. */
export const StudyMarkersDialog: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const { t } = useTranslation();
  const [more, setMore] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("organization.studyMarkers.title")}
      description={t("organization.studyMarkers.rule", {
        example: "Important, la dérivée d'une constante est nulle.",
      })}
      closeLabel={t("common.close")}
      footer={
        <>
          {!more && (
            <Button variant="secondary" onClick={() => setMore(true)}>
              {t("settingsPage.voice.moreMarkers")}
            </Button>
          )}
          <Button onClick={onClose}>{t("common.close")}</Button>
        </>
      }
    >
      <dl className="divide-y divide-hairline">
        {STUDY_MARKERS.map((marker) => (
          <Said key={marker.said} {...marker} />
        ))}
      </dl>
      {more && (
        <div className="nova-rise flex flex-col gap-4 pt-5 text-sm leading-relaxed text-text-secondary">
          <div>
            <h3 className="text-[15px] font-[640] text-text">
              {t("organization.studyMarkers.blocksTitle")}
            </h3>
            <dl className="divide-y divide-hairline">
              {COURSE_BLOCKS.map(({ said, written, numbered }) => (
                <Said
                  key={said}
                  said={said}
                  written={numbered ? written + NUMBERING_HINT : written}
                />
              ))}
            </dl>
            <p className="mt-1.5">
              {t("organization.studyMarkers.numbering", {
                example: "Exemple 3",
              })}
            </p>
          </div>
          <div>
            <h3 className="text-[15px] font-[640] text-text">
              {t("organization.studyMarkers.formulaTitle")}
            </h3>
            <p className="mt-1">
              {t("organization.studyMarkers.formula", {
                said: FORMULA_EXAMPLE.said,
                written: FORMULA_EXAMPLE.written,
              })}
            </p>
            <p className="mt-1">
              {FORMULA_WORDS.map(
                ({ said, written }) => `« ${said} » ${written}`,
              ).join(" · ")}
            </p>
          </div>
          <div>
            <h3 className="text-[15px] font-[640] text-text">
              {t("organization.studyMarkers.layoutTitle")}
            </h3>
            <p className="mt-1">
              {LAYOUT_COMMANDS.map((command) => `« ${command} »`).join(" · ")}
            </p>
          </div>
          <p>{t("organization.studyMarkers.search", { marker: "À revoir" })}</p>
          <p>
            {t("organization.studyMarkers.english", {
              phrases: ENGLISH_MARKERS.join(", "),
            })}
          </p>
        </div>
      )}
    </Dialog>
  );
};
