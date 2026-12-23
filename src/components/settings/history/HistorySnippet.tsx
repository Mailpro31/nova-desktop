import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Input } from "../../ui/Input";
import { Field } from "../../ui/Menu";
import { Textarea } from "../../ui/Textarea";
import { loadOrganizationSession } from "@/lib/organizationSession";
import { OrganizationApi, campusErrorText } from "@/lib/organizationApi";

/**
 * Faire d'une dictée un snippet. L'élève a déjà dit ce texte une fois : il
 * choisit ce qu'il dira la prochaine fois pour le retrouver, en une ou
 * plusieurs façons séparées par une virgule. Le snippet est enregistré sur le
 * serveur de l'établissement, comme ceux de « Mes mots ».
 */
export const HistorySnippet: React.FC<{
  text: string;
  onClose: () => void;
}> = ({ text, onClose }) => {
  const { t } = useTranslation();
  const [trigger, setTrigger] = useState("");
  const [content, setContent] = useState(text);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const session = await loadOrganizationSession();
    if (!session) {
      toast.error(t("settings.history.snippet.error"));
      return;
    }
    setSaving(true);
    try {
      await new OrganizationApi(session.server_url).addSnippet(
        trigger.trim(),
        content.trim(),
      );
      toast.success(
        t("settings.history.snippet.saved", { trigger: trigger.trim() }),
      );
      onClose();
    } catch (err) {
      toast.error(
        campusErrorText(err, t("settings.history.snippet.error")) ||
          t("settings.history.snippet.error"),
      );
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      title={t("settings.history.snippet.start")}
      description={t("organization.snippets.aliases", {
        example: "mon matricule, mon numéro étudiant",
      })}
      closeLabel={t("common.close")}
      closeOnBackdrop={!trigger}
      onOpenChange={onClose}
      footer={
        <>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            form="history-snippet"
            disabled={saving || !trigger.trim() || !content.trim()}
          >
            {t("settings.history.snippet.save")}
          </Button>
        </>
      }
    >
      <form
        id="history-snippet"
        className="flex flex-col gap-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Field label={t("settings.history.snippet.trigger")}>
          <Input
            type="text"
            value={trigger}
            onChange={(event) => setTrigger(event.target.value)}
            placeholder={t("organization.snippets.triggerPlaceholder")}
          />
        </Field>
        <Field label={t("organization.snippets.contentLabel")}>
          <Textarea
            value={content}
            onChange={(event) => setContent(event.target.value)}
            rows={4}
          />
        </Field>
      </form>
    </Dialog>
  );
};
