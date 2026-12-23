import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Trash2 } from "@/components/icons/iconsax";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { IconButton } from "@/components/ui/Menu";
import {
  campusErrorText,
  OrganizationApi,
  type OrganizationRuleEntry,
} from "@/lib/organizationApi";
import { loadOrganizationSession } from "@/lib/organizationSession";

/** Les consignes suivies à chaque mise au propre : l'école, puis l'élève. */
export const FormattingRulesDialog: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => {
  const { t } = useTranslation();
  const [shared, setShared] = useState<OrganizationRuleEntry[]>([]);
  const [personal, setPersonal] = useState<OrganizationRuleEntry[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(true);

  /** Fait l'action, s'il y en a une, puis relit les règles du serveur. */
  const sync = useCallback(
    async (action?: (api: OrganizationApi) => Promise<unknown>) => {
      setBusy(true);
      try {
        const session = await loadOrganizationSession();
        if (!session) return false;
        const api = new OrganizationApi(session.server_url);
        await action?.(api);
        const rules = await api.getFormattingRules();
        setShared(rules.shared || []);
        setPersonal(rules.personal || []);
        return true;
      } catch (error) {
        const message = campusErrorText(
          error,
          t("organization.errors.network"),
        );
        if (message) toast.error(message);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void sync();
  }, [sync]);

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("organization.formatting.title")}
      description={t("organization.formatting.description")}
      closeLabel={t("common.close")}
      footer={<Button onClick={onClose}>{t("common.close")}</Button>}
    >
      <form
        className="flex flex-wrap justify-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!text.trim() || busy) return;
          void sync((api) => api.addFormattingRule(text.trim())).then(
            (done) => done && setText(""),
          );
        }}
      >
        <Input
          aria-label={t("organization.formatting.addRule")}
          placeholder={t("organization.formatting.rulePlaceholder")}
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="min-w-[240px] flex-1"
        />
        <Button type="submit" disabled={!text.trim() || busy}>
          {t("organization.formatting.addRule")}
        </Button>
      </form>
      <h3 className="mt-5 text-[15px] font-[640] text-text">
        {t("organization.formatting.personalTitle")}
      </h3>
      <Rules
        rules={personal}
        empty={t("organization.formatting.personalEmpty")}
        action={(rule) => (
          <IconButton
            icon={Trash2}
            label={t("common.delete")}
            danger
            disabled={busy}
            onClick={() =>
              void sync((api) => api.deleteFormattingRule(rule.id))
            }
          />
        )}
      />
      <h3 className="mt-5 text-[15px] font-[640] text-text">
        {t("organization.formatting.sharedTitle")}
      </h3>
      <Rules rules={shared} empty={t("organization.formatting.sharedEmpty")} />
    </Dialog>
  );
};

const Rules: React.FC<{
  rules: OrganizationRuleEntry[];
  empty: string;
  action?: (rule: OrganizationRuleEntry) => React.ReactNode;
}> = ({ rules, empty, action }) =>
  rules.length === 0 ? (
    <p className="py-2 text-sm text-text-secondary">{empty}</p>
  ) : (
    <ul className="divide-y divide-hairline">
      {rules.map((rule) => (
        <li
          key={rule.id}
          className="flex min-h-12 items-center justify-between gap-3 py-1.5 text-sm leading-relaxed text-text"
        >
          {rule.rule}
          {action?.(rule)}
        </li>
      ))}
    </ul>
  );
