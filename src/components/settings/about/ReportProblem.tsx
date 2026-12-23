import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { platform, version as osVersion } from "@tauri-apps/plugin-os";
import { toast } from "sonner";

import { commands } from "@/bindings";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Menu";
import { Textarea } from "@/components/ui/Textarea";
import { getLastErrorCode } from "@/lib/attentionNotifications";
import { buildSupportReport, DESCRIPTION_MAX } from "@/lib/supportReport";

interface Diagnostics {
  device?: { total_memory_mb?: number };
  checks?: Array<{ id: string; status: string }>;
}

/** « Signaler un problème » : envoie au serveur de l'école un rapport sans dictée. */
export const ReportProblemDialog: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const { t } = useTranslation();
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);

  const send = async () => {
    setBusy(true);
    try {
      const diagnostics = await invoke<Diagnostics>(
        "run_performance_diagnostics",
      ).catch(() => null);
      const report = buildSupportReport({
        appVersion: await getVersion().catch(() => ""),
        platform: platform(),
        osVersion: osVersion(),
        totalMemoryMb: diagnostics?.device?.total_memory_mb ?? null,
        checks: diagnostics?.checks ?? [],
        lastErrorCode: getLastErrorCode(),
        now: new Date(),
        description,
      });
      const result = await commands.sendSupportReport(report);
      if (result.status !== "ok") throw new Error(result.error);
      onClose();
      toast.success(t("organization.reportProblem.sent"));
    } catch {
      toast.error(t("organization.reportProblem.failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("organization.reportProblem.title")}
      description={t("organization.reportProblem.description")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button disabled={busy} onClick={() => void send()}>
            {busy
              ? t("organization.reportProblem.sending")
              : t("organization.reportProblem.send")}
          </Button>
        </>
      }
    >
      <Field label={t("organization.reportProblem.descriptionLabel")}>
        <Textarea
          maxLength={DESCRIPTION_MAX}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </Field>
      <p className="mt-2 text-[13px] leading-snug text-text-secondary">
        {t("organization.reportProblem.warning")}
      </p>
    </Dialog>
  );
};
