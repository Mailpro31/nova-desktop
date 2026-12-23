import React, { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { commands } from "@/bindings";
import {
  Copy,
  FileAudio,
  PencilLine,
  RefreshCw,
} from "@/components/icons/iconsax";
import { useOrganizationWording } from "@/hooks/useOrganizationWording";
import { OrganizationApi, campusErrorText } from "@/lib/organizationApi";
import { loadOrganizationSession } from "@/lib/organizationSession";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Card, MenuItem, MenuRow } from "../../ui/Menu";
import { useStyles } from "../post-processing/useStyles";
import { StyleDot } from "./StyleRow";

const DEFAULT_STYLE = "nova_style_course_notes";

/** Un enregistrement devient un texte, mis en forme si l'élève le veut. */
export const FileTranscription: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const { t } = useTranslation();
  const word = useOrganizationWording();
  const allStyles = useStyles().styles;
  const styles = allStyles.filter((style) => !style.disabledByOrganization);
  const [styleId, setStyleId] = useState<string | null>(DEFAULT_STYLE);
  const style = styles.find((item) => item.id === styleId);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const transcribe = async (file: File) => {
    const session = await loadOrganizationSession();
    if (!session) {
      toast.error(word("sessionExpired"));
      return;
    }
    setBusy(file.name);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let text = await new OrganizationApi(
        session.server_url,
      ).transcribeAudioFile(bytes, file.name);
      if (style && text.trim()) {
        const styled = await commands.formatTextInStyle(text, style.id);
        if (styled.status === "ok") text = styled.data;
        // Le texte transcrit reste : seule la mise en forme a échoué.
        else toast.warning(t("organization.files.formatFailed"));
      }
      setResult(text);
    } catch (error) {
      console.error("File transcription failed:", error);
      const message = campusErrorText(error, t("organization.files.error"));
      if (message) toast.error(message);
    } finally {
      setBusy(null);
    }
  };

  const copy = async () => {
    const copied = await commands.copyFormattedText(result ?? "");
    if (copied.status === "ok") toast.success(t("history.copied"));
    else toast.error(t("settings.history.copyError"));
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !busy && onClose()}
      title={t("organization.files.title")}
      description={t("organization.files.description")}
      closeLabel={t("common.close")}
      dismissible={!busy}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={!!busy}>
            {result === null ? t("common.cancel") : t("common.close")}
          </Button>
          {result === null ? (
            <Button disabled={!!busy} onClick={() => input.current?.click()}>
              {t("organization.files.choose")}
            </Button>
          ) : (
            <Button onClick={() => void copy()}>
              <Copy size={17} aria-hidden="true" />
              {t("history.copy")}
            </Button>
          )}
        </>
      }
    >
      <input
        ref={input}
        data-testid="audio-file"
        type="file"
        accept=".wav,.mp3,.m4a,.ogg,audio/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void transcribe(file);
        }}
      />
      {result !== null ? (
        <div
          tabIndex={0}
          className="max-h-[340px] select-text overflow-y-auto whitespace-pre-wrap rounded-control bg-inset p-4 text-[15px] leading-relaxed text-text"
        >
          {result}
        </div>
      ) : (
        <>
          <div
            aria-busy={!!busy}
            onDragOver={(event) => {
              event.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setOver(false);
              const file = event.dataTransfer.files?.[0];
              if (file && !busy) void transcribe(file);
            }}
            className={`flex min-h-[172px] flex-col items-center justify-center gap-1 rounded-card border-2 border-dashed border-accent p-6 text-center transition-[background-color,transform] duration-[240ms] ease-spring ${
              over ? "scale-[1.015] bg-hover" : ""
            }`}
          >
            {busy ? (
              <>
                <RefreshCw
                  size={32}
                  aria-hidden="true"
                  className="mb-2 animate-spin text-accent"
                />
                <p role="status" className="text-[15px] font-[610] text-text">
                  {t("organization.files.transcribing")}
                </p>
                <p className="max-w-full truncate text-sm text-text-secondary">
                  {busy}
                </p>
              </>
            ) : (
              <>
                <FileAudio
                  size={38}
                  aria-hidden="true"
                  className="mb-2 text-accent"
                />
                <p className="text-[15px] font-[610] text-text">
                  {t("organization.files.dropzone")}
                </p>
                <p className="text-sm text-text-secondary">
                  {t("organization.files.supportedFormats")}
                </p>
              </>
            )}
          </div>
          <Card className="mt-4">
            <MenuRow
              icon={PencilLine}
              title={t("organization.files.format")}
              value={style?.name ?? t("organization.files.formatNone")}
              disabled={!!busy}
            >
              {(close) => (
                <>
                  <MenuItem
                    title={t("organization.files.formatNone")}
                    selected={!style}
                    onClick={() => {
                      setStyleId(null);
                      close();
                    }}
                  />
                  {styles.map((item) => (
                    <MenuItem
                      key={item.id}
                      media={<StyleDot id={item.id} />}
                      title={item.name}
                      selected={item.id === style?.id}
                      onClick={() => {
                        setStyleId(item.id);
                        close();
                      }}
                    />
                  ))}
                </>
              )}
            </MenuRow>
          </Card>
        </>
      )}
    </Dialog>
  );
};
