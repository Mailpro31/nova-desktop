import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import { toast } from "sonner";

import { commands } from "@/bindings";
import { useOsType } from "@/hooks/useOsType";
import { useSettings } from "@/hooks/useSettings";
import { getKeyName, normalizeKey } from "@/lib/utils/keyboard";
import { KeyboardShortcut } from "../ui/KeyboardShortcut";
import { isReservedKey, joinKeys } from "./shortcutKeys";

interface HandyKeysEvent {
  is_key_down: boolean;
  hotkey_string: string;
}

// Une seule file : arrêter l'écoute, la relancer et réactiver le raccourci
// restent dans l'ordre, même quand une fenêtre se ferme pendant un appel.
let queue: Promise<unknown> = Promise.resolve();
export function inShortcutQueue(task: () => Promise<unknown>): Promise<void> {
  const next = queue.then(task).then(
    () => undefined,
    (error) => console.error("Shortcut capture failed:", error),
  );
  queue = next;
  return next;
}

/**
 * La touche actuelle, en grand, à l'écoute tant qu'elle est affichée et que Nova
 * est au premier plan : appuyer sur une autre touche la remplace. Le raccourci est suspendu pendant ce temps,
 * sinon l'essayer lancerait une dictée.
 */
export const ShortcutCapture: React.FC<{ id: string }> = ({ id }) => {
  const { t } = useTranslation();
  const { getSetting, updateBinding } = useSettings();
  const osType = useOsType();
  const native = getSetting("keyboard_implementation") === "handy_keys";
  const binding = getSetting("bindings")?.[id]?.current_binding ?? "";
  const [held, setHeld] = useState("");
  const [round, setRound] = useState(0);
  const [focused, setFocused] = useState(() => document.hasFocus());

  const latest = useRef({ binding, updateBinding, t });
  latest.current = { binding, updateBinding, t };

  // L'écoute native entend tout Windows : sans cela, une touche tapée dans une
  // autre application deviendrait le raccourci.
  useEffect(() => {
    const onFocus = () => setFocused(true);
    const onBlur = () => {
      setFocused(false);
      setHeld("");
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useEffect(() => {
    if (!focused) return;
    let closed = false;
    let saved = false;
    let keys: string[] = [];
    let down: string[] = [];
    let unlisten: (() => void) | undefined;

    const save = (keysToSave: string) => {
      if (closed || saved) return;
      saved = true;
      void inShortcutQueue(async () => {
        const { binding: previous, updateBinding: update, t } = latest.current;
        if (native) await commands.stopHandyKeysRecording();
        try {
          await update(id, keysToSave);
        } catch (error) {
          toast.error(
            t("settings.general.shortcut.errors.set", { error: String(error) }),
          );
          try {
            if (previous) await update(id, previous);
          } catch {
            toast.error(t("settings.general.shortcut.errors.reset"));
          }
        }
      }).then(() => {
        if (closed) return;
        setHeld("");
        setRound((value) => value + 1);
      });
    };

    void inShortcutQueue(async () => {
      if (closed) return;
      await commands.suspendBinding(id);
      if (!native) return;
      let current = "";
      unlisten = await listen<HandyKeysEvent>("handy-keys-event", (event) => {
        const { hotkey_string, is_key_down } = event.payload;
        if (is_key_down && hotkey_string) {
          // Une combinaison réservée efface aussi l'Alt déjà tenu.
          current = isReservedKey(hotkey_string) ? "" : hotkey_string;
          setHeld(current);
        } else if (!is_key_down && current) save(current);
      });
      await commands.startHandyKeysRecording(id);
    });

    // Écouté aussi avec l'écoute native : F5 ne doit pas recharger la fenêtre.
    const onKeyDown = (event: KeyboardEvent) => {
      const key = normalizeKey(getKeyName(event, osType));
      if (down.length === 0 && isReservedKey(key)) return;
      event.preventDefault();
      if (native || event.repeat) return;
      if (!down.includes(key)) down.push(key);
      if (!keys.includes(key)) keys.push(key);
      setHeld(joinKeys(keys));
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (native) return;
      const key = normalizeKey(getKeyName(event, osType));
      if (!down.includes(key)) return;
      event.preventDefault();
      down = down.filter((item) => item !== key);
      if (down.length === 0 && keys.length > 0) {
        save(joinKeys(keys));
        keys = [];
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);

    return () => {
      closed = true;
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      void inShortcutQueue(async () => {
        unlisten?.();
        // Après un choix, le raccourci est déjà réactivé par l'enregistrement.
        if (saved) return;
        if (native) await commands.stopHandyKeysRecording();
        await commands.resumeBinding(id);
      });
    };
  }, [id, native, osType, round, focused]);

  return (
    <div
      aria-live="polite"
      className="flex min-h-[76px] items-center justify-center"
    >
      {held || binding ? (
        <KeyboardShortcut binding={held || binding} size="lg" />
      ) : (
        <span className="text-sm text-text-secondary">
          {t("settings.general.shortcut.pressKeys")}
        </span>
      )}
    </div>
  );
};
