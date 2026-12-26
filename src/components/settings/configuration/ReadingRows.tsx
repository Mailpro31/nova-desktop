import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";

import {
  MessageSquare,
  Sparkles,
  Palette,
  TextSelect,
  Volume2,
} from "@/components/icons/iconsax";
import { AppChip } from "@/components/ui/AppPicker";
import {
  MenuField,
  MenuItem,
  MenuLabel,
  MenuRow,
  MenuSeparator,
  Row,
  Segment,
} from "@/components/ui/Menu";
import { Switch } from "@/components/ui/Switch";
import { useSettings } from "@/hooks/useSettings";
import { nameOfApp, useAppChoices } from "@/lib/appChoices";
import { getOrbThemeId, ORB_THEMES, setOrbThemeId } from "@/lib/orbTheme";
import {
  loadReadingComfort,
  MOTIONS,
  READING_COMFORT_EVENT,
  READING_FONTS,
  saveReadingComfort,
  SPACINGS,
  SPEECH_RATES,
  systemReducesMotion,
  TEXT_SIZES,
  type ReadingComfort,
} from "@/lib/readingComfort";
import { speak } from "@/lib/speech";
import { applyTheme } from "@/lib/utils/theme";

function rateKey(rate: number): "slow" | "normal" | "fast" {
  if (rate < 1) return "slow";
  if (rate > 1) return "fast";
  return "normal";
}

/** Le réglage sous son nom : ces choix sont trop longs pour tenir à côté. */
const Choice: React.FC<{ title: string; children: React.ReactNode }> = ({
  title,
  children,
}) => (
  <div className="flex flex-col items-start gap-1.5 px-2.5 py-2 text-sm font-[560] text-text">
    {title}
    {children}
  </div>
);

/** Taille, espacement, police et voix : l'exemple change sous les yeux. */
export const ReadingRow: React.FC = () => {
  const { t, i18n } = useTranslation();
  const [comfort, setComfort] = useState<ReadingComfort>(loadReadingComfort);

  useEffect(() => {
    const reload = () => setComfort(loadReadingComfort());
    window.addEventListener(READING_COMFORT_EVENT, reload);
    return () => window.removeEventListener(READING_COMFORT_EVENT, reload);
  }, []);

  const update = (change: Partial<ReadingComfort>) => {
    const next = { ...comfort, ...change };
    setComfort(next);
    saveReadingComfort(next);
  };

  return (
    <MenuRow
      icon={TextSelect}
      title={t("settingsPage.reading.title")}
      value={t(`settings.readingComfort.textSize.${comfort.textSize}`)}
      width={430}
    >
      {() => (
        <>
          <MenuLabel>{t("settingsPage.reading.example")}</MenuLabel>
          <p className="mx-1 mb-1 rounded-[13px] bg-inset px-3 py-2.5 text-[15px] leading-relaxed text-text">
            {t("settingsPage.reading.sample")}
          </p>
          <Choice title={t("settings.readingComfort.textSize.title")}>
            <Segment
              label={t("settings.readingComfort.textSize.title")}
              options={TEXT_SIZES.map((value) => ({
                value,
                label: t(`settings.readingComfort.textSize.${value}`),
              }))}
              value={comfort.textSize}
              onChange={(textSize) => update({ textSize })}
            />
          </Choice>
          <Choice title={t("settings.readingComfort.spacing.title")}>
            <Segment
              label={t("settings.readingComfort.spacing.title")}
              options={SPACINGS.map((value) => ({
                value,
                label: t(`settings.readingComfort.spacing.${value}`),
              }))}
              value={comfort.spacing}
              onChange={(spacing) => update({ spacing })}
            />
          </Choice>
          <Choice title={t("settings.readingComfort.font.title")}>
            <Segment
              label={t("settings.readingComfort.font.title")}
              options={READING_FONTS.map((value) => ({
                value,
                label: t(`settings.readingComfort.font.${value}`),
              }))}
              value={comfort.font}
              onChange={(font) => update({ font })}
            />
          </Choice>
          <Choice title={t("settings.readingComfort.speechRate.title")}>
            <Segment
              label={t("settings.readingComfort.speechRate.title")}
              options={SPEECH_RATES.map((rate) => ({
                value: String(rate),
                label: t(`settings.readingComfort.speechRate.${rateKey(rate)}`),
              }))}
              value={String(comfort.speechRate)}
              onChange={(rate) => update({ speechRate: Number(rate) })}
            />
          </Choice>
          <MenuSeparator />
          <MenuItem
            icon={Volume2}
            title={t("settingsPage.reading.listen")}
            onClick={() =>
              speak(t("settings.readingComfort.speechRate.sample"), {
                uiLanguage: i18n.language,
                rate: comfort.speechRate,
              })
            }
          />
        </>
      )}
    </MenuRow>
  );
};

const THEMES = ["light", "dark", "system"] as const;

export const ThemeRow: React.FC = () => {
  const { t } = useTranslation();
  const { getSetting, updateSetting } = useSettings();
  return (
    <Row icon={Palette} title={t("settingsPage.theme")}>
      <Segment
        label={t("settingsPage.theme")}
        options={THEMES.map((value) => ({
          value,
          label: t(`theme.options.${value}`),
        }))}
        value={getSetting("theme") ?? "system"}
        onChange={(theme) => {
          applyTheme(theme);
          void updateSetting("theme", theme);
        }}
      />
    </Row>
  );
};

/** Les animations de Nova, même quand Windows a coupé les siennes. */
export const MotionRow: React.FC = () => {
  const { t } = useTranslation();
  const [motion, setMotion] = useState(() => loadReadingComfort().motion);
  return (
    <Row
      icon={Sparkles}
      title={t("settingsPage.motion.title")}
      hint={
        motion === "system" && systemReducesMotion()
          ? t("settingsPage.motion.windowsOff")
          : undefined
      }
    >
      <Segment
        label={t("settingsPage.motion.title")}
        options={MOTIONS.map((value) => ({
          value,
          label: t(
            value === "system"
              ? "theme.options.system"
              : `settingsPage.motion.${value}`,
          ),
        }))}
        value={motion}
        onChange={(value) => {
          setMotion(value);
          saveReadingComfort({ ...loadReadingComfort(), motion: value });
        }}
      />
    </Row>
  );
};

/** Les deux bulles : celle de la dictée, celle du texte sélectionné. */
export const BubbleRow: React.FC = () => {
  const { t } = useTranslation();
  const { settings, getSetting, updateSetting, refreshSettings } =
    useSettings();
  const [orb, setOrb] = useState(getOrbThemeId);
  const shown = (getSetting("overlay_style") ?? "live") !== "none";
  const live = (getSetting("overlay_style") ?? "live") === "live";
  // Tout ce qui n'est pas « top » se lit « bottom », comme dans le moteur.
  const position = getSetting("overlay_position") === "top" ? "top" : "bottom";
  const persistent =
    (settings as { persistent_overlay?: boolean } | null)?.persistent_overlay ??
    true;
  const onSelection = getSetting("selection_bubble_enabled") ?? true;
  const blocklist = getSetting("selection_bubble_blocklist") ?? [];
  const choices = useAppChoices(blocklist.length > 0);

  const setPersistent = async (enabled: boolean) => {
    await invoke("change_persistent_overlay_setting", { enabled }).catch(
      (error) => console.error("Persistent overlay not saved:", error),
    );
    await refreshSettings();
  };

  return (
    <MenuRow
      icon={MessageSquare}
      title={t("settingsPage.bubble.title")}
      value={t(
        shown
          ? `settings.advanced.overlay.position.options.${position}`
          : "settingsPage.bubble.hidden",
      )}
      width={390}
    >
      {() => (
        <>
          <MenuLabel>{t("settingsPage.bubble.dictation")}</MenuLabel>
          <MenuField title={t("settingsPage.bubble.shown")}>
            <Switch
              label={t("settingsPage.bubble.shown")}
              checked={shown}
              onChange={(value) =>
                void updateSetting("overlay_style", value ? "live" : "none")
              }
            />
          </MenuField>
          {shown && (
            <>
              <MenuField title={t("settingsPage.bubble.persistent")}>
                <Switch
                  label={t("settingsPage.bubble.persistent")}
                  checked={persistent}
                  onChange={(value) => void setPersistent(value)}
                />
              </MenuField>
              <MenuField title={t("settingsPage.bubble.live")}>
                <Switch
                  label={t("settingsPage.bubble.live")}
                  checked={live}
                  onChange={(value) =>
                    void updateSetting(
                      "overlay_style",
                      value ? "live" : "minimal",
                    )
                  }
                />
              </MenuField>
              <MenuField title={t("settingsPage.bubble.position")}>
                <Segment
                  label={t("settingsPage.bubble.position")}
                  options={(["top", "bottom"] as const).map((value) => ({
                    value,
                    label: t(
                      `settings.advanced.overlay.position.options.${value}`,
                    ),
                  }))}
                  value={position}
                  onChange={(value) =>
                    void updateSetting("overlay_position", value)
                  }
                />
              </MenuField>
              <MenuField title={t("settingsPage.bubble.color")}>
                <span className="flex gap-1.5">
                  {ORB_THEMES.map((theme) => (
                    <button
                      key={theme.id}
                      type="button"
                      aria-label={theme.label}
                      title={theme.label}
                      aria-pressed={orb === theme.id}
                      onClick={() => {
                        setOrb(theme.id);
                        setOrbThemeId(theme.id);
                      }}
                      className="nova-press h-6 w-6 cursor-pointer rounded-full outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent aria-pressed:outline-2 aria-pressed:outline-accent"
                      style={{
                        background: `radial-gradient(circle at 34% 30%, ${theme.stops.join(", ")})`,
                      }}
                    />
                  ))}
                </span>
              </MenuField>
            </>
          )}
          <MenuSeparator />
          <MenuLabel>{t("settingsPage.bubble.selection")}</MenuLabel>
          <MenuField title={t("settingsPage.bubble.onSelection")}>
            <Switch
              label={t("settingsPage.bubble.onSelection")}
              checked={onSelection}
              onChange={(value) =>
                void updateSetting("selection_bubble_enabled", value)
              }
            />
          </MenuField>
          {onSelection && blocklist.length > 0 && (
            <>
              <MenuLabel>{t("bubble.settings.blocked")}</MenuLabel>
              <div className="flex flex-wrap gap-1.5 px-2.5 pb-1.5">
                {blocklist.map((process) => (
                  <AppChip
                    key={process}
                    id={process}
                    choices={choices}
                    label={t("bubble.settings.unblock", {
                      app: nameOfApp(process, choices),
                    })}
                    onRemove={() =>
                      void updateSetting(
                        "selection_bubble_blocklist",
                        blocklist.filter((name) => name !== process),
                      )
                    }
                  />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </MenuRow>
  );
};
