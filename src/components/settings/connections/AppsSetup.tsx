import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowUpRight } from "@/components/icons/iconsax";

import { AppLogo } from "@/components/shared/AppLogo";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import {
  Card,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Popover,
  Row,
} from "@/components/ui/Menu";
import {
  CONNECTIONS,
  connectionById,
  type Connection,
} from "@/lib/bubble/connections";
import {
  CHOSEN_GROUPS,
  DEFAULT_APPS,
  loadBubblePreferences,
  saveBubblePreferences,
  type BubblePreferences,
  type ChosenGroup,
} from "@/lib/bubble/preferences";

/** La page d'accueil d'une application, pour s'y connecter. */
function homeOf(url: string): string {
  const base = url.split("{q}")[0];
  return base.startsWith("http") ? new URL(base).origin : base;
}

/**
 * Une application par usage, et la connexion une fois pour toutes (demande de
 * Sash, 24/10). Une IA ou un site qui demande de se connecter perd la question
 * passée dans l'adresse ; connecté d'avance, l'élève n'a plus rien à coller.
 * Sert au premier lancement et dans Applications.
 */
export const AppsSetup: React.FC = () => {
  const { t } = useTranslation();
  const [apps, setApps] = useState(loadBubblePreferences);
  const [linking, setLinking] = useState<Connection | null>(null);

  // Relu à chaque geste : la page Applications écrit au même endroit.
  const update = (change: (now: BubblePreferences) => BubblePreferences) => {
    const next = change(loadBubblePreferences());
    setApps(next);
    saveBubblePreferences(next);
  };
  const choose = (group: ChosenGroup, connection: Connection) => {
    update((now) => ({
      ...now,
      apps: { ...now.apps, [group]: connection.id },
    }));
    if (!apps.connected.includes(connection.id)) setLinking(connection);
  };
  const setConnected = (id: string, connected: boolean) =>
    update((now) => ({
      ...now,
      connected: [
        ...now.connected.filter((other) => other !== id),
        ...(connected ? [id] : []),
      ],
    }));

  return (
    <>
      <Card>
        {CHOSEN_GROUPS.map((group) => {
          const chosen =
            connectionById(apps.apps[group]) ??
            connectionById(DEFAULT_APPS[group])!;
          const connected = apps.connected.includes(chosen.id);
          const choices = CONNECTIONS.filter((c) => c.group === group);
          const item = (connection: Connection, close: () => void) => (
            <MenuItem
              key={connection.id}
              media={<AppLogo connection={connection} size={26} />}
              title={connection.name}
              hint={
                connection.id === DEFAULT_APPS[group] && group !== "translate"
                  ? t("connections.schoolAccount")
                  : undefined
              }
              selected={connection.id === chosen.id}
              onClick={() => {
                close();
                choose(group, connection);
              }}
            />
          );
          return (
            <Row
              key={group}
              media={<AppLogo connection={chosen} size={30} />}
              title={chosen.name}
              hint={t(`connections.use.${group}`)}
            >
              <Popover
                label={t(`connections.use.${group}`)}
                trigger={(props) => (
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={t("connections.changeFor", {
                      use: t(`connections.use.${group}`),
                    })}
                    {...props}
                  >
                    {t("connections.change")}
                  </Button>
                )}
              >
                {(close) => (
                  <>
                    <MenuLabel>{t("connections.recommended")}</MenuLabel>
                    {choices
                      .filter((c) => c.id === DEFAULT_APPS[group])
                      .map((c) => item(c, close))}
                    <MenuLabel>{t("connections.others")}</MenuLabel>
                    {choices
                      .filter((c) => c.id !== DEFAULT_APPS[group])
                      .map((c) => item(c, close))}
                    <MenuSeparator />
                    <MenuItem
                      icon={connected ? undefined : ArrowUpRight}
                      title={t(
                        connected
                          ? "connections.linkedTo"
                          : "bubble.setup.signIn",
                        { app: chosen.name },
                      )}
                      selected={connected || undefined}
                      onClick={() => {
                        close();
                        if (connected) setConnected(chosen.id, false);
                        else setLinking(chosen);
                      }}
                    />
                  </>
                )}
              </Popover>
            </Row>
          );
        })}
      </Card>
      {linking && (
        <Dialog
          open
          size="sm"
          title={
            <span className="flex items-center gap-3">
              <AppLogo connection={linking} size={34} />
              {t("connections.link.title", { app: linking.name })}
            </span>
          }
          description={t("connections.link.body")}
          closeLabel={t("common.close")}
          onOpenChange={() => setLinking(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setLinking(null)}>
                {t("connections.link.later")}
              </Button>
              <Button
                variant="primary"
                className="inline-flex items-center gap-1.5"
                onClick={() => {
                  void openUrl(homeOf(linking.url));
                  setConnected(linking.id, true);
                  setLinking(null);
                }}
              >
                {t("connections.link.signIn")}
                <ArrowUpRight size={16} aria-hidden="true" />
              </Button>
            </>
          }
        />
      )}
    </>
  );
};
