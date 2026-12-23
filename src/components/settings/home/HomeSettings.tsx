import React, { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { toast } from "sonner";

import { commands } from "@/bindings";
import { Check, Copy, FileAudio } from "@/components/icons/iconsax";
import { useSettings } from "@/hooks/useSettings";
import { styleColor } from "@/lib/styleColors";
import { useOrganizationStore } from "@/stores/organizationStore";
import { formatRelativeTime } from "@/utils/dateFormat";
import type { SidebarSection } from "../../Sidebar";
import { Button } from "../../ui/Button";
import { KeyboardShortcut } from "../../ui/KeyboardShortcut";
import {
  Card,
  IconButton,
  Row,
  SectionLabel,
  SharpText,
  StyleTag,
} from "../../ui/Menu";
import { dictationText, historyStyleLabel } from "../history/useHistoryGroups";
import { MicrophoneRow } from "../MicrophoneRow";
import { ShortcutDialog } from "../ShortcutDialog";
import { FileTranscription } from "./FileTranscription";
import NovaOrb from "./NovaOrb";
import { PilotSurvey } from "./PilotSurvey";
import { StyleRow } from "./StyleRow";
import { useHomeState, type HomeState } from "./useHomeState";

interface HomeSettingsProps {
  onNavigate?: (section: SidebarSection) => void;
}

/** Accueil : Nova est-il prêt, comment dicter, et la dernière dictée. */
export const HomeSettings: React.FC<HomeSettingsProps> = ({ onNavigate }) => {
  const { t } = useTranslation();
  const home = useHomeState();
  const connected = useOrganizationStore((state) => state.session !== null);
  const [open, setOpen] = useState<"key" | "file" | null>(null);

  return (
    <>
      <section className="mb-[26px] flex flex-col items-center pt-[18px] text-center">
        <NovaOrb state={home.orb} size={88} />
        <h1
          className="mt-5 text-[32px] font-[640] leading-tight tracking-[-0.02em] text-text"
          // L'état est annoncé, pas seulement peint par l'orbe.
          aria-live="polite"
        >
          <SharpText text={t(`home.hero.${home.situation}.title`)} />
        </h1>
        <HeroAction
          home={home}
          onNavigate={onNavigate}
          onChangeKey={() => setOpen("key")}
        />
      </section>

      <Card>
        <StyleRow onCreate={() => onNavigate?.("postprocessing")} />
        <MicrophoneRow title={t("home.active.microphone")} />
        <Row
          icon={FileAudio}
          title={t("organization.files.title")}
          onClick={() => setOpen("file")}
        />
      </Card>

      {home.lastEntry && <LastDictation entry={home.lastEntry} />}

      {home.showChecklist && (
        <section>
          <SectionLabel>{t("home.checklist.title")}</SectionLabel>
          <Card>
            {home.checklist.map((item) => (
              <Row
                key={item.id}
                media={<ChecklistMark done={item.done} />}
                title={
                  <>
                    {t(item.labelKey)}
                    <span className="sr-only">
                      {" "}
                      {item.done
                        ? t("home.checklist.done")
                        : t("home.checklist.todo")}
                    </span>
                  </>
                }
                onClick={
                  item.target && !item.done
                    ? () => onNavigate?.(item.target!)
                    : undefined
                }
              />
            ))}
          </Card>
        </section>
      )}

      {connected && !home.isNewUser && <PilotSurvey />}

      {open === "key" && <ShortcutDialog onClose={() => setOpen(null)} />}
      {open === "file" && <FileTranscription onClose={() => setOpen(null)} />}
    </>
  );
};

/** La coche et le cercle vide se distinguent par leur forme, pas la couleur. */
const ChecklistMark: React.FC<{ done: boolean }> = ({ done }) => (
  <span
    aria-hidden="true"
    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
      done
        ? "bg-accent text-on-accent"
        : "shadow-[inset_0_0_0_1.5px_var(--color-hairline-strong)]"
    }`}
  >
    {done && <Check size={12} />}
  </span>
);

const LastDictation: React.FC<{
  entry: NonNullable<HomeState["lastEntry"]>;
}> = ({ entry }) => {
  const { t, i18n } = useTranslation();
  const { getSetting } = useSettings();
  const styles = getSetting("post_process_prompts") ?? [];
  const style = historyStyleLabel(entry.post_process_prompt, styles);
  const text = dictationText(entry);

  const copy = async () => {
    const result = await commands.copyFormattedText(text);
    if (result.status === "ok") toast.success(t("history.copied"));
    else toast.error(t("settings.history.copyError"));
  };

  return (
    <section>
      <SectionLabel>{t("home.active.lastDictation")}</SectionLabel>
      <Card>
        <div className="flex min-h-[58px] items-start gap-3 py-3">
          <div className="min-w-0 flex-1">
            <p className="line-clamp-3 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-text">
              {text || t("settings.history.transcriptionFailed")}
            </p>
            <p className="mt-2 flex items-center gap-2 text-sm text-text-secondary">
              {style && (
                <StyleTag
                  color={styleColor(
                    styles.find((item) => item.name === style)?.id ?? style,
                  )}
                >
                  {style}
                </StyleTag>
              )}
              {formatRelativeTime(String(entry.timestamp), i18n.language)}
            </p>
          </div>
          {text && (
            <IconButton
              icon={Copy}
              label={t("settings.history.copyToClipboard")}
              onClick={() => void copy()}
            />
          )}
        </div>
      </Card>
    </section>
  );
};

/** L'action qui suit l'état : la touche, ou l'endroit où le problème se règle. */
const HeroAction: React.FC<{
  home: HomeState;
  onNavigate?: (section: SidebarSection) => void;
  onChangeKey: () => void;
}> = ({ home, onNavigate, onChangeKey }) => {
  const { t } = useTranslation();
  const { getSetting } = useSettings();
  const { situation, shortcut } = home;

  if (
    situation === "checking" ||
    situation === "listening" ||
    situation === "processing"
  )
    return null;

  // Le texte est dans le presse-papiers : la touche à presser vaut mieux qu'un
  // bouton vers les réglages.
  if (situation === "insertionFailed") {
    return (
      <>
        <p className="mt-3 max-w-[420px] text-[16.5px] text-text-secondary">
          {t("home.hero.insertionFailed.detail")}
        </p>
        <KeyboardShortcut binding="Ctrl+V" className="mt-3" />
      </>
    );
  }

  if (
    shortcut &&
    (situation === "ready" || situation === "organizationLocal")
  ) {
    return (
      <>
        <p className="mt-3 flex flex-wrap items-center justify-center gap-2 text-[16.5px] text-text-secondary">
          <Trans
            i18nKey={
              getSetting("push_to_talk") ? "home.hero.hold" : "home.hero.press"
            }
            components={{
              shortcut: (
                <button
                  type="button"
                  title={t("home.key.title")}
                  onClick={onChangeKey}
                  className="nova-press cursor-pointer rounded-[10px]"
                >
                  <KeyboardShortcut binding={shortcut} />
                </button>
              ),
            }}
          />
        </p>
        {situation === "organizationLocal" && (
          // Un repli muet se lirait comme un choix : dire quel serveur se tait.
          <p
            className="mt-3 max-w-[460px] text-sm text-warning"
            role="status"
            aria-live="polite"
          >
            {home.organizationSuspended
              ? t("organization.suspended.title")
              : t("home.hero.organizationLocal.detail", {
                  server:
                    home.serverName ??
                    t("home.hero.organizationLocal.unknownServer"),
                })}
          </p>
        )}
      </>
    );
  }

  return (
    <>
      <p className="mt-3 max-w-[420px] text-[16.5px] text-text-secondary">
        {t(`home.hero.${situation}.detail`)}
      </p>
      <Button
        className="mt-4"
        onClick={() =>
          situation === "shortcutMissing"
            ? onChangeKey()
            : onNavigate?.("configuration")
        }
      >
        {situation === "shortcutMissing"
          ? t("home.key.title")
          : t("home.hero.openSettings")}
      </Button>
    </>
  );
};

export default HomeSettings;
