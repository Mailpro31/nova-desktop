import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getVersion } from "@tauri-apps/api/app";
import { emit } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";

import { commands } from "@/bindings";
import {
  ArrowUpRight,
  Bug,
  CircleHelp,
  Compass,
  FileText,
  History,
  RefreshCw,
  RotateCcw,
} from "@/components/icons/iconsax";
import { MenuItem, MenuRow, MenuSeparator } from "@/components/ui/Menu";
import { requestTourReplay } from "@/lib/featureTour";
import { ReportProblemDialog } from "../about/ReportProblem";

/** Version, aide, et ce qu'on ouvre quand on cherche un problème. */
export const AboutRow: React.FC = () => {
  const { t } = useTranslation();
  const [version, setVersion] = useState("");
  const [reporting, setReporting] = useState(false);

  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch(() => undefined);
  }, []);

  const items = [
    {
      icon: Compass,
      title: t("featureTour.replay.button"),
      run: requestTourReplay,
    },
    {
      icon: Bug,
      title: t("organization.reportProblem.title"),
      run: () => setReporting(true),
    },
    {
      icon: FileText,
      title: t("settingsPage.about.data"),
      run: () => void commands.openAppDataDir(),
    },
    {
      icon: History,
      title: t("settingsPage.about.logs"),
      run: () => void commands.openLogDir(),
    },
    {
      icon: ArrowUpRight,
      title: t("settings.about.sourceCode.button"),
      run: () => void openUrl("https://novaspeak.app"),
    },
    {
      icon: RotateCcw,
      title: t("settings.about.restart.title"),
      // Processus verrouillé, mise à jour en cours : recharger la fenêtre
      // plutôt qu'un bouton qui ne fait rien.
      run: () => void relaunch().catch(() => window.location.reload()),
    },
  ];

  return (
    <>
      <MenuRow
        icon={CircleHelp}
        title={t("settingsPage.about.title")}
        value={version}
      >
        {(close) => (
          <>
            <MenuItem
              icon={RefreshCw}
              title={t("footer.checkForUpdates")}
              hint={t("settingsPage.about.version", { version })}
              onClick={() => {
                close();
                void emit("check-for-updates");
              }}
            />
            <MenuSeparator />
            {items.map(({ icon, title, run }) => (
              <MenuItem
                key={title}
                icon={icon}
                title={title}
                onClick={() => {
                  close();
                  run();
                }}
              />
            ))}
            {/* CC BY 4.0 : la voix SIWIS doit être citée (serveur #169). */}
            <p className="px-2.5 pb-1.5 pt-2 text-[12.5px] leading-snug text-text-secondary">
              {t("settings.about.credits.voice")}
            </p>
          </>
        )}
      </MenuRow>
      {reporting && <ReportProblemDialog onClose={() => setReporting(false)} />}
    </>
  );
};
