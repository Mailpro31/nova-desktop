import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { commands } from "@/bindings";
import {
  ArrowUpRight,
  Search,
  type IconType,
} from "@/components/icons/iconsax";
import antidote from "@/assets/connections/antidote.png";
import lexibar from "@/assets/connections/lexibar.png";
import windows from "@/assets/connections/windows.png";
import { AppLogo } from "@/components/shared/AppLogo";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card, MenuLabel, MenuRow, Row } from "@/components/ui/Menu";
import { Switch } from "@/components/ui/Switch";
import { CONNECTIONS, type ConnectionGroup } from "@/lib/bubble/connections";
import {
  loadBubblePreferences,
  saveBubblePreferences,
} from "@/lib/bubble/preferences";
import { AppsSetup } from "./AppsSetup";
import { TimetableRow } from "./TimetableRow";

const LEARN: ConnectionGroup[] = ["math", "words", "search"];
const SHARE: ConnectionGroup[] = ["share"];

/** Quand la bulle montre cette application : dit sous son nom. */
function whenKey(id: string, group: ConnectionGroup): string | undefined {
  if (id === "google") return "connections.when.always";
  if (id === "wiktionary") return "connections.when.foreign";
  if (group === "math") return "connections.when.formula";
  if (group === "words") return "connections.when.word";
  if (group === "search") return "connections.when.topic";
  return undefined;
}

/** Une famille d'applications : chacune se coupe d'un interrupteur. */
const FamilyRow: React.FC<{
  icon: IconType;
  title: string;
  hint: (number: number) => string;
  intro: string;
  groups: ConnectionGroup[];
}> = ({ icon: Icon, title, hint, intro, groups }) => {
  const { t } = useTranslation();
  const [hidden, setHidden] = useState(() => loadBubblePreferences().hidden);
  const apps = groups.flatMap((group) =>
    CONNECTIONS.filter((connection) => connection.group === group),
  );
  const shown = apps.filter(({ id }) => !hidden.includes(id));

  const toggle = (id: string, on: boolean) => {
    const now = loadBubblePreferences();
    const next = [
      ...now.hidden.filter((other) => other !== id),
      ...(on ? [] : [id]),
    ];
    saveBubblePreferences({ ...now, hidden: next });
    setHidden(next);
  };

  return (
    <MenuRow
      // 26 px au total, comme les logos : les noms partent du même bord.
      media={
        <Icon size={20} aria-hidden="true" className="mx-[3px] shrink-0" />
      }
      title={title}
      hint={shown.length > 1 ? hint(shown.length) : intro}
      width={520}
      value={
        <span className="flex -space-x-1.5" aria-hidden="true">
          {shown.slice(0, 4).map((connection) => (
            <span
              key={connection.id}
              className="flex h-7 w-7 items-center justify-center rounded-[9px] bg-pop-solid shadow-[0_0_0_1px_var(--color-hairline)]"
            >
              <AppLogo connection={connection} size={18} />
            </span>
          ))}
        </span>
      }
    >
      {() => (
        <>
          <MenuLabel>{intro}</MenuLabel>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(230px,100%),1fr))] gap-x-3">
            {apps.map((connection) => {
              const when = whenKey(connection.id, connection.group);
              return (
                <div
                  key={connection.id}
                  className="flex min-h-[52px] items-center gap-2.5 px-2.5"
                >
                  <AppLogo connection={connection} size={26} />
                  <span className="min-w-0 flex-1 text-sm font-[560]">
                    <span className="block break-words">{connection.name}</span>
                    {when && (
                      <span className="block text-[12.5px] font-normal text-text-secondary">
                        {t(when)}
                      </span>
                    )}
                  </span>
                  <Switch
                    label={connection.name}
                    checked={!hidden.includes(connection.id)}
                    onChange={(on) => toggle(connection.id, on)}
                  />
                </div>
              );
            })}
          </div>
        </>
      )}
    </MenuRow>
  );
};

const LOCAL_LOGOS = { antidote, lexibar };
const LOCAL_APPS = ["antidote", "lexibar"] as const;

/**
 * Applications : une par usage pour ce qu'on choisit, le reste rangé derrière
 * deux lignes, puis l'emploi du temps et les outils déjà sur ce PC (n° 25, 33).
 */
export const ConnectionsSettings: React.FC = () => {
  const { t } = useTranslation();
  const openLocal = async (app: (typeof LOCAL_APPS)[number]) => {
    const result = await commands.openInstalledApp(app);
    if (result.status === "ok" && !result.data) {
      toast.info(
        t("connections.local.missing", {
          app: app === "antidote" ? "Antidote" : "Lexibar",
        }),
      );
    }
  };
  return (
    <>
      <PageHeader
        title={t("sidebar.connections")}
        description={t("connections.description")}
      />
      <div className="space-y-4">
        <AppsSetup />
        <Card>
          <FamilyRow
            icon={Search}
            title={t("connections.learn.title")}
            hint={(number) => t("connections.learn.hint", { number })}
            intro={t("connections.learn.intro")}
            groups={LEARN}
          />
          <FamilyRow
            icon={ArrowUpRight}
            title={t("bubble.group.share")}
            hint={(number) => t("connections.shareHint", { number })}
            intro={t("connections.shareIntro")}
            groups={SHARE}
          />
        </Card>
        <Card>
          <TimetableRow />
        </Card>
        <Card>
          <Row
            media={<AppLogo connection={{ logo: windows }} size={26} />}
            title={t("connections.windows.title")}
            hint={t("connections.windows.description")}
            onClick={() => void commands.openWindowsTypingSettings()}
          />
          {LOCAL_APPS.map((app) => (
            <Row
              key={app}
              media={
                <AppLogo connection={{ logo: LOCAL_LOGOS[app] }} size={26} />
              }
              title={t(`connections.local.${app}`)}
              onClick={() => void openLocal(app)}
            />
          ))}
        </Card>
      </div>
    </>
  );
};
