import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { type } from "@tauri-apps/plugin-os";

import {
  Bookmark,
  Keyboard,
  Mic,
  RotateCcw,
  User,
  Volume2,
} from "@/components/icons/iconsax";
import {
  MenuField,
  MenuItem,
  MenuLabel,
  MenuRow,
  MenuSeparator,
} from "@/components/ui/Menu";
import { KeyboardShortcut } from "@/components/ui/KeyboardShortcut";
import { Slider } from "@/components/ui/Slider";
import { Switch } from "@/components/ui/Switch";
import { useSettings } from "@/hooks/useSettings";
import { useOsType } from "@/hooks/useOsType";
import { formatKeyCombination } from "@/lib/utils/keyboard";
import { gainInDecibels } from "@/lib/voiceCalibration";
import { StudyMarkersDialog } from "../general/StudyMarkersSection";
import { inShortcutQueue, ShortcutCapture } from "../ShortcutCapture";
import { VoiceCalibration } from "../VoiceCalibration";

const isDefault = (name: string | null | undefined) =>
  !name || name.toLowerCase() === "default";

/** La touche qui lance la dictée, et celle qui l'annule. */
export const ShortcutRow: React.FC = () => {
  const { t } = useTranslation();
  const { getSetting, updateSetting, resetBinding } = useSettings();
  const osType = useOsType();
  const [id, setId] = useState<"transcribe" | "cancel">("transcribe");
  const bindings = getSetting("bindings");
  const pushToTalk = getSetting("push_to_talk") ?? false;
  // Touche tenue : relâcher suffit, il n'y a rien à annuler au clavier.
  const canCancel = !pushToTalk && type() !== "linux";
  const current = bindings?.[id]?.current_binding ?? "";
  const original = bindings?.[id]?.default_binding ?? "";

  return (
    <MenuRow
      icon={Keyboard}
      title={t("settingsPage.key.title")}
      value={
        <KeyboardShortcut
          binding={bindings?.transcribe?.current_binding ?? ""}
        />
      }
      onOpen={() => setId("transcribe")}
    >
      {() => (
        <>
          <MenuLabel>
            {t(
              id === "transcribe"
                ? "settingsPage.key.title"
                : "settingsPage.key.cancel",
            )}
          </MenuLabel>
          <ShortcutCapture key={id} id={id} />
          <p className="pb-1.5 text-center text-[13px] text-text-secondary">
            {t("settingsPage.key.hint")}
          </p>
          <MenuSeparator />
          {id === "transcribe" && (
            <MenuField title={t("home.key.hold")}>
              <Switch
                label={t("home.key.hold")}
                checked={pushToTalk}
                onChange={(value) => void updateSetting("push_to_talk", value)}
              />
            </MenuField>
          )}
          {canCancel && (
            <MenuItem
              title={t(
                id === "transcribe"
                  ? "settingsPage.key.cancel"
                  : "settingsPage.key.title",
              )}
              end={
                <KeyboardShortcut
                  binding={
                    bindings?.[id === "transcribe" ? "cancel" : "transcribe"]
                      ?.current_binding ?? ""
                  }
                />
              }
              onClick={() =>
                setId(id === "transcribe" ? "cancel" : "transcribe")
              }
            />
          )}
          {original && original !== current && (
            <MenuItem
              icon={RotateCcw}
              title={t("settingsPage.key.reset", {
                key: formatKeyCombination(original, osType),
              })}
              onClick={() => void inShortcutQueue(() => resetBinding(id))}
            />
          )}
        </>
      )}
    </MenuRow>
  );
};

/** Les signaux de début et de fin, et le son du PC pendant la dictée. */
export const SoundRow: React.FC = () => {
  const { t } = useTranslation();
  const {
    getSetting,
    updateSetting,
    audioFeedbackEnabled,
    outputDevices,
    refreshOutputDevices,
  } = useSettings();
  const output = getSetting("selected_output_device");
  const volume = getSetting("audio_feedback_volume") ?? 0.5;

  return (
    <MenuRow
      icon={Volume2}
      title={t("settingsPage.sound.title")}
      value={t(
        audioFeedbackEnabled
          ? "settingsPage.sound.on"
          : "settingsPage.sound.off",
      )}
      width={350}
      onOpen={() => void refreshOutputDevices()}
    >
      {() => (
        <>
          <MenuField title={t("settingsPage.sound.signal")}>
            <Switch
              label={t("settingsPage.sound.signal")}
              checked={audioFeedbackEnabled}
              onChange={(value) => void updateSetting("audio_feedback", value)}
            />
          </MenuField>
          <MenuField title={t("settingsPage.sound.mute")}>
            <Switch
              label={t("settingsPage.sound.mute")}
              checked={getSetting("mute_while_recording") ?? false}
              onChange={(value) =>
                void updateSetting("mute_while_recording", value)
              }
            />
          </MenuField>
          {audioFeedbackEnabled && (
            <>
              <MenuField title={t("settings.sound.volume.title")}>
                <Slider
                  label={t("settings.sound.volume.title")}
                  min={0}
                  max={1}
                  step={0.05}
                  value={volume}
                  valueText={`${Math.round(volume * 100)} %`}
                  onChange={(value) =>
                    void updateSetting("audio_feedback_volume", value)
                  }
                />
              </MenuField>
              <MenuSeparator />
              <MenuLabel>{t("settingsPage.sound.output")}</MenuLabel>
              <MenuItem
                title={t("microphone.automatic")}
                hint={t("settingsPage.sound.outputHint")}
                selected={isDefault(output)}
                onClick={() =>
                  void updateSetting("selected_output_device", "Default")
                }
              />
              {outputDevices
                .filter((device) => !isDefault(device.name))
                .map((device) => (
                  <MenuItem
                    key={device.name}
                    title={device.name}
                    selected={device.name === output}
                    onClick={() =>
                      void updateSetting("selected_output_device", device.name)
                    }
                  />
                ))}
            </>
          )}
        </>
      )}
    </MenuRow>
  );
};

/** Ce que Nova apprend de la voix, et ce qu'on peut lui dire. */
export const VoiceRow: React.FC = () => {
  const { t } = useTranslation();
  const { getSetting } = useSettings();
  const [shown, setShown] = useState<"calibration" | "markers" | null>(null);
  const decibels = gainInDecibels(getSetting("input_gain"));

  return (
    <>
      <MenuRow
        icon={User}
        title={t("settingsPage.voice.title")}
        value={decibels > 0 ? t("settingsPage.voice.set") : undefined}
      >
        {(close) => (
          <>
            <MenuLabel>{t("settingsPage.voice.menu")}</MenuLabel>
            <MenuItem
              icon={Mic}
              title={t("settingsPage.voice.calibrate")}
              hint={t("settingsPage.voice.calibrateHint")}
              onClick={() => {
                close();
                setShown("calibration");
              }}
            />
            <MenuItem
              icon={Bookmark}
              title={t("settingsPage.voice.markers")}
              hint={t("settingsPage.voice.markersHint")}
              onClick={() => {
                close();
                setShown("markers");
              }}
            />
          </>
        )}
      </MenuRow>
      {shown === "calibration" && (
        <VoiceCalibration onClose={() => setShown(null)} />
      )}
      {shown === "markers" && (
        <StudyMarkersDialog onClose={() => setShown(null)} />
      )}
    </>
  );
};
