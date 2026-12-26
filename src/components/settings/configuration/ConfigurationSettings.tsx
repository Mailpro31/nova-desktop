import React from "react";
import { useTranslation } from "react-i18next";

import { Languages } from "@/components/icons/iconsax";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card, MenuRow, SectionLabel } from "@/components/ui/Menu";
import { SearchList } from "@/components/ui/SearchList";
import { useSettings } from "@/hooks/useSettings";
import { changeAppLanguage, SUPPORTED_LANGUAGES } from "@/i18n";
import { MicrophoneRow } from "../MicrophoneRow";
import { OrganizationConnectionSettings } from "../organization/OrganizationConnectionSettings";
import { AboutRow } from "./AboutRow";
import { ShortcutRow, SoundRow, VoiceRow } from "./DictationRows";
import { BubbleRow, MotionRow, ReadingRow, ThemeRow } from "./ReadingRows";

/**
 * Tous les réglages sur une page : une ligne dit ce qui est réglé, et s'ouvre
 * sur place. Ce que l'élève apporte à la dictée vit dans « Mes mots » et
 * « Styles », pas ici.
 */
export const ConfigurationSettings: React.FC = () => {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t("sidebar.settings")} />
      <SectionLabel>{t("settingsPage.groups.dictate")}</SectionLabel>
      <Card>
        <ShortcutRow />
        <MicrophoneRow title={t("home.active.microphone")} />
        <SoundRow />
        <VoiceRow />
      </Card>
      <SectionLabel>{t("settingsPage.groups.read")}</SectionLabel>
      <Card>
        <ReadingRow />
        <ThemeRow />
        <MotionRow />
        <BubbleRow />
      </Card>
      <SectionLabel>{t("settingsPage.groups.nova")}</SectionLabel>
      <Card>
        <LanguageRow />
        <AboutRow />
        {/* La seule surface d'où l'on peut rattacher un compte quand aucune
            organisation n'est liée. */}
        <OrganizationConnectionSettings />
      </Card>
    </>
  );
};

const LanguageRow: React.FC = () => {
  const { t, i18n } = useTranslation();
  const { settings, updateSetting } = useSettings();
  // La langue réellement affichée : le réglage peut dire « fr-FR ».
  const current = i18n.language;
  return (
    <MenuRow
      icon={Languages}
      title={t("settingsPage.language.title")}
      value={
        SUPPORTED_LANGUAGES.find(({ code }) => code === current)?.nativeName
      }
    >
      {(close) => (
        <SearchList
          placeholder={t("settings.general.language.searchPlaceholder")}
          emptyLabel={t("settings.general.language.noResults")}
          options={SUPPORTED_LANGUAGES.map(({ code, nativeName, name }) => ({
            value: code,
            label: nativeName,
            hint: name === nativeName ? undefined : name,
          }))}
          selected={current}
          onSelect={(code) => {
            close();
            void changeAppLanguage(code).then(() =>
              updateSetting("app_language", code),
            );
          }}
        />
      )}
    </MenuRow>
  );
};

export default ConfigurationSettings;
