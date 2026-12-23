import React, { useState } from "react";
import { useTranslation } from "react-i18next";

import { commands } from "@/bindings";
import { Mic, Volume2 } from "@/components/icons/iconsax";
import { useSettings } from "@/hooks/useSettings";
import { gainInDecibels } from "@/lib/voiceCalibration";
import {
  MenuField,
  MenuItem,
  MenuLabel,
  MenuRow,
  MenuSeparator,
} from "../ui/Menu";
import { Slider } from "../ui/Slider";
import { VoiceCalibration } from "./VoiceCalibration";

const isDefault = (name: string | null | undefined) =>
  !name || name.toLowerCase() === "default";

/** Le plus fort gain accepté par le moteur : `MAX_GAIN`, voice_calibration.rs. */
const MAX_DECIBELS = 18;

/** Choisir le micro, son niveau, et l'essayer. */
export const MicrophoneRow: React.FC<{ title: string }> = ({ title }) => {
  const { t } = useTranslation();
  const {
    getSetting,
    updateSetting,
    refreshSettings,
    audioDevices,
    refreshAudioDevices,
  } = useSettings();
  const selected = getSetting("selected_microphone");
  const [testing, setTesting] = useState(false);
  const [draft, setDraft] = useState<number | null>(null);
  const decibels = draft ?? gainInDecibels(getSetting("input_gain"));

  const saveLevel = async () => {
    if (draft === null) return;
    await commands.setInputGain(10 ** (draft / 20));
    await refreshSettings();
    setDraft(null);
  };

  return (
    <>
      <MenuRow
        icon={Mic}
        title={title}
        value={isDefault(selected) ? t("microphone.automatic") : selected}
        onOpen={() => void refreshAudioDevices()}
      >
        {(close) => (
          <>
            <MenuLabel>{t("microphone.choose")}</MenuLabel>
            <MenuItem
              title={t("microphone.automatic")}
              hint={t("microphone.automaticHint")}
              selected={isDefault(selected)}
              onClick={() => {
                void updateSetting("selected_microphone", "Default");
                close();
              }}
            />
            {audioDevices
              .filter((device) => !isDefault(device.name))
              .map((device) => (
                <MenuItem
                  key={device.name}
                  title={device.name}
                  selected={device.name === selected}
                  onClick={() => {
                    void updateSetting("selected_microphone", device.name);
                    close();
                  }}
                />
              ))}
            <MenuSeparator />
            <div
              onPointerUp={() => void saveLevel()}
              onKeyUp={() => void saveLevel()}
              onBlur={() => void saveLevel()}
            >
              <MenuField title={t("microphone.level")}>
                <Slider
                  label={t("microphone.level")}
                  min={0}
                  max={MAX_DECIBELS}
                  step={1}
                  value={Math.min(decibels, MAX_DECIBELS)}
                  valueText={`+${decibels} dB`}
                  onChange={setDraft}
                />
              </MenuField>
            </div>
            <MenuItem
              icon={Volume2}
              title={t("microphone.test")}
              onClick={() => {
                close();
                setTesting(true);
              }}
            />
          </>
        )}
      </MenuRow>
      {testing && <VoiceCalibration onClose={() => setTesting(false)} />}
    </>
  );
};
