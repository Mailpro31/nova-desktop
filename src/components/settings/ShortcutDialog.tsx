import React, { useState } from "react";
import { useTranslation } from "react-i18next";

import { useSettings } from "@/hooks/useSettings";
import { formatKeyCombination } from "@/lib/utils/keyboard";
import { useOsType } from "@/hooks/useOsType";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Card, Row } from "../ui/Menu";
import { Switch } from "../ui/Switch";
import { inShortcutQueue, ShortcutCapture } from "./ShortcutCapture";

/** « Changer la touche », depuis l'accueil. */
export const ShortcutDialog: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const { t } = useTranslation();
  const { getSetting, updateSetting, updateBinding } = useSettings();
  const osType = useOsType();
  const binding = getSetting("bindings")?.transcribe?.current_binding ?? "";
  const pushToTalk = getSetting("push_to_talk") ?? false;
  const [initial] = useState({ binding, pushToTalk });

  const cancel = () => {
    onClose();
    if (pushToTalk !== initial.pushToTalk)
      void updateSetting("push_to_talk", initial.pushToTalk);
    if (binding !== initial.binding && initial.binding)
      // Après la fermeture : la capture remet d'abord le raccourci en service.
      setTimeout(
        () =>
          void inShortcutQueue(() =>
            updateBinding("transcribe", initial.binding),
          ),
      );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && cancel()}
      title={t("home.key.title")}
      description={t("home.key.description")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={cancel}>
            {t("common.cancel")}
          </Button>
          <Button onClick={onClose}>
            {t("home.key.keep", { key: formatKeyCombination(binding, osType) })}
          </Button>
        </>
      }
    >
      <ShortcutCapture id="transcribe" />
      <Card className="mt-4">
        <Row title={t("home.key.hold")} hint={t("home.key.holdHint")}>
          <Switch
            label={t("home.key.hold")}
            checked={pushToTalk}
            onChange={(value) => void updateSetting("push_to_talk", value)}
          />
        </Row>
      </Card>
    </Dialog>
  );
};
