import React from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { useSettings } from "@/hooks/useSettings";
import { VoiceCalibrationStep } from "../onboarding/VoiceCalibrationStep";

/** Le réglage de la voix du premier lancement, à refaire quand on veut. */
export const VoiceCalibration: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const { t } = useTranslation();
  const { refreshSettings } = useSettings();
  const close = async () => {
    onClose();
    await refreshSettings();
  };
  return createPortal(
    <div className="nova-sky fixed inset-0 z-50">
      <VoiceCalibrationStep
        stepIndex={-1}
        stepCount={0}
        onSkip={close}
        skipLabel={t("common.cancel")}
        onDone={close}
      />
    </div>,
    document.body,
  );
};
