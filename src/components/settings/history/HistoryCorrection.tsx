import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { commands, type LearnableTerm } from "@/bindings";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Card, Row } from "../../ui/Menu";
import { Switch } from "../../ui/Switch";
import { Textarea } from "../../ui/Textarea";

const termKey = (term: LearnableTerm) => `${term.heard}→${term.expected}`;

/**
 * Corriger une dictée, et apprendre de la correction.
 *
 * Ce que l'élève corrige est ce que le moteur entend mal chez lui. Nova le lui
 * **propose** pour son vocabulaire — qui guide aussi, côté serveur, la
 * transcription suivante. Chaque terme se décoche ; rien n'est ajouté sans un
 * clic. Ce qui peut s'apprendre, et surtout ce qui ne s'apprend jamais (un mot
 * courant, une majuscule de début de phrase, une phrase réécrite), est décidé
 * côté Rust : `voice_calibration::corrected_terms`.
 */
export const HistoryCorrection: React.FC<{
  entryId: number;
  text: string;
  onClose: () => void;
}> = ({ entryId, text, onClose }) => {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(text);
  const [saving, setSaving] = useState(false);
  const [terms, setTerms] = useState<LearnableTerm[]>([]);
  const [rejected, setRejected] = useState<string[]>([]);
  const learning = terms.length > 0;

  const save = async () => {
    setSaving(true);
    const result = await commands.correctHistoryEntry(entryId, draft);
    setSaving(false);
    if (result.status === "error") {
      toast.error(t("settings.history.correction.error"));
      return;
    }
    if (result.data.length === 0) onClose();
    else setTerms(result.data);
  };

  const learn = async () => {
    const accepted = terms.filter((term) => !rejected.includes(termKey(term)));
    setSaving(true);
    for (const term of accepted) {
      await commands.learnOrganizationDictionary(term.heard, term.expected);
    }
    if (accepted.length > 0)
      toast.success(t("settings.history.correction.learned"));
    onClose();
  };

  return (
    <Dialog
      open
      title={t(
        learning
          ? "settings.history.correction.learnTitle"
          : "settings.history.correction.start",
      )}
      description={
        learning ? t("settings.history.correction.proposal") : undefined
      }
      closeLabel={t("common.close")}
      // Un clic à côté ne doit pas perdre un texte déjà corrigé.
      closeOnBackdrop={draft === text}
      onOpenChange={onClose}
      footer={
        <>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            {t(learning ? "settings.history.correction.skip" : "common.cancel")}
          </Button>
          <Button
            disabled={saving || !draft.trim()}
            onClick={() => void (learning ? learn() : save())}
          >
            {t(
              learning
                ? "settings.history.correction.learn"
                : "settings.history.correction.save",
            )}
          </Button>
        </>
      }
    >
      {learning ? (
        <Card>
          {terms.map((term) => {
            const key = termKey(term);
            const label = t("settings.history.correction.term", {
              expected: term.expected,
              heard: term.heard,
            });
            return (
              <Row key={key} title={label}>
                <Switch
                  label={label}
                  checked={!rejected.includes(key)}
                  onChange={(on) =>
                    setRejected((now) =>
                      on ? now.filter((other) => other !== key) : [...now, key],
                    )
                  }
                />
              </Row>
            );
          })}
        </Card>
      ) : (
        <Textarea
          aria-label={t("settings.history.correction.field")}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          rows={8}
          className="w-full"
        />
      )}
    </Dialog>
  );
};
