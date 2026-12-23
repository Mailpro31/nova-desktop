import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { toast } from "sonner";

import { commands, type HistoryEntry } from "@/bindings";
import {
  ClipboardList,
  Download,
  FileText,
  ListCollapse,
} from "@/components/icons/iconsax";
import anki from "@/assets/connections/anki.png";
import { AppLogo } from "@/components/shared/AppLogo";
import { MenuItem } from "@/components/ui/Menu";
import {
  clockTime,
  exportFileName,
  revisionCards,
  toAnkiCsv,
  toMarkdown,
  toOpml,
} from "@/lib/revisionExport";
import { revisionSheet, SHEET_SECTIONS } from "@/lib/revisionSheet";

type Format = "markdown" | "anki" | "mindmap";

const FORMATS = {
  markdown: { extension: "md", icon: FileText },
  anki: { extension: "csv", icon: Download },
  mindmap: { extension: "opml", icon: ListCollapse },
} as const;

const ANKI_ERRORS: Record<string, string> = {
  anki_not_running: "history.export.ankiNotRunning",
  anki_too_old: "history.export.ankiTooOld",
  anki_no_model: "history.export.ankiNoModel",
  anki_error: "history.export.ankiFailed",
};

interface RevisionProps {
  /** Les dictées à réviser : une seule, une journée ou un cours. */
  entries: HistoryEntry[];
  /** Le nom de l'ensemble : « Aujourd'hui », « Hier », ou le cours. */
  section: string;
  /** Le jour à nommer, en secondes. Aujourd'hui sinon. */
  date?: number;
  onDone: () => void;
}

const longDate = (language: string, date?: number) =>
  new Intl.DateTimeFormat(language, { dateStyle: "long" }).format(
    date === undefined ? new Date() : new Date(date * 1000),
  );

/**
 * Copier la fiche de révision, mise en forme, pour la coller dans Word ou
 * OneNote. Elle ne contient que ce que l'élève a dit et marqué
 * (`revisionSheet`) : rien n'est rédigé par un modèle, rien ne quitte le poste.
 */
export const RevisionSheetItem: React.FC<RevisionProps> = ({
  entries,
  section,
  date,
  onDone,
}) => {
  const { t, i18n } = useTranslation();

  const copy = async () => {
    onDone();
    const sections = Object.fromEntries(
      SHEET_SECTIONS.map(({ key }) => [
        key,
        t(`revisionSheet.sections.${key}`),
      ]),
    ) as Record<(typeof SHEET_SECTIONS)[number]["key"], string>;
    const text = revisionSheet(
      entries,
      {
        title: t("revisionSheet.title", {
          name: `${section} — ${longDate(i18n.language, date)}`,
        }),
        sections,
        slide: (label) => label,
        empty: t("revisionSheet.empty"),
      },
      (at) => clockTime(at, i18n.language),
    );
    try {
      const result = await commands.copyFormattedText(text);
      if (result.status === "error") throw new Error(result.error);
      toast.success(t("revisionSheet.copied"));
    } catch {
      toast.error(t("revisionSheet.failed"));
    }
  };

  return (
    <MenuItem
      icon={ClipboardList}
      title={t("revisionSheet.button")}
      onClick={() => void copy()}
    />
  );
};

/**
 * Exporter pour réviser : des notes, des cartes Anki, une carte mentale. Le
 * fichier est écrit là où l'élève le choisit ; rien ne quitte le poste.
 */
export const RevisionExportItems: React.FC<RevisionProps> = ({
  entries,
  section,
  date,
  onDone,
}) => {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const title = t("history.export.title", {
    section,
    date: longDate(i18n.language, date),
  });

  // Envoyer directement dans Anki : quatre étapes d'import en moins pour un
  // élève dyspraxique. Les codes d'erreur viennent de `commands::anki`.
  const sendToAnki = async () => {
    const cards = revisionCards(entries);
    if (cards.length === 0) {
      toast.info(t("history.export.noCards"));
      return;
    }
    setBusy(true);
    try {
      const result = await commands.ankiSendCards(title, cards);
      if (result.status === "error") {
        toast.error(
          t(ANKI_ERRORS[result.error] ?? "history.export.ankiFailed"),
        );
        return;
      }
      const { added, skipped, deck } = result.data;
      toast.success(
        skipped > 0
          ? t("history.export.ankiSentSkipped", { count: added, skipped, deck })
          : t("history.export.ankiSent", { count: added, deck }),
      );
      onDone();
    } catch {
      toast.error(t("history.export.ankiFailed"));
    } finally {
      setBusy(false);
    }
  };

  const exportAs = async (format: Format) => {
    if (format === "anki" && revisionCards(entries).length === 0) {
      toast.info(t("history.export.noCards"));
      return;
    }
    const content =
      format === "markdown"
        ? toMarkdown(entries, title, (at) => clockTime(at, i18n.language))
        : format === "anki"
          ? toAnkiCsv(entries, title)
          : toOpml(entries, title, t("history.export.notes"));
    setBusy(true);
    try {
      const path = await save({
        defaultPath: exportFileName(title, FORMATS[format].extension),
      });
      // Fenêtre fermée : il n'y a rien à dire.
      if (!path) return;
      await writeTextFile(path, content);
      toast.success(t("history.export.saved"));
      onDone();
    } catch {
      toast.error(t("history.export.failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {(Object.keys(FORMATS) as Format[]).map((format) => (
        <MenuItem
          key={format}
          icon={FORMATS[format].icon}
          title={t(`history.export.${format}`)}
          disabled={busy}
          onClick={() => void exportAs(format)}
        />
      ))}
      <MenuItem
        media={<AppLogo connection={{ logo: anki }} size={19} />}
        title={t("history.export.ankiSend")}
        disabled={busy}
        onClick={() => void sendToAnki()}
      />
    </>
  );
};
