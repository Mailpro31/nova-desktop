import React, { useState } from "react";
import { useTranslation } from "react-i18next";

import { Keyboard, Languages } from "@/components/icons/iconsax";
import { useSettings } from "@/hooks/useSettings";
import {
  getLanguageLabel,
  SELECTABLE_LANGUAGES,
} from "@/lib/constants/languages";
import { MicrophoneRow } from "../settings/MicrophoneRow";
import { ShortcutDialog } from "../settings/ShortcutDialog";
import { KeyboardShortcut } from "../ui/KeyboardShortcut";
import { Card, MenuRow, Row } from "../ui/Menu";
import { SearchList } from "../ui/SearchList";
import OnboardingStepShell from "./OnboardingStepShell";

interface CustomizeStepProps {
  stepIndex: number;
  stepCount: number;
  onBack: () => void;
  onContinue: () => void;
}

/** Trois décisions : le micro, la langue dictée, la touche. */
export const CustomizeStep: React.FC<CustomizeStepProps> = ({
  stepIndex,
  stepCount,
  onBack,
  onContinue,
}) => {
  const { t } = useTranslation();
  const { getSetting, updateSetting } = useSettings();
  const [changingKey, setChangingKey] = useState(false);
  const language = getSetting("selected_language") || "auto";

  return (
    <OnboardingStepShell
      title={t("onboarding.customize.title")}
      subtitle={t("onboarding.customize.subtitle")}
      stepIndex={stepIndex}
      stepCount={stepCount}
      onBack={onBack}
      onContinue={onContinue}
      continueLabel={t("onboarding.step.continue")}
    >
      <Card className="w-full">
        <MicrophoneRow title={t("home.active.microphone")} />
        <MenuRow
          icon={Languages}
          title={t("settings.general.language.title")}
          value={
            getLanguageLabel(language) ?? t("settings.general.language.auto")
          }
        >
          {(close) => (
            <SearchList
              placeholder={t("settings.general.language.searchPlaceholder")}
              emptyLabel={t("settings.general.language.noResults")}
              options={SELECTABLE_LANGUAGES}
              selected={language}
              onSelect={(value) => {
                close();
                void updateSetting("selected_language", value);
              }}
            />
          )}
        </MenuRow>
        <Row
          icon={Keyboard}
          title={t("settingsPage.key.title")}
          value={
            <KeyboardShortcut
              binding={
                getSetting("bindings")?.transcribe?.current_binding ?? ""
              }
            />
          }
          onClick={() => setChangingKey(true)}
        />
      </Card>
      {changingKey && <ShortcutDialog onClose={() => setChangingKey(false)} />}
    </OnboardingStepShell>
  );
};

export default CustomizeStep;
