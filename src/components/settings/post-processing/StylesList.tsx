import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import {
  Ban,
  ListFilter,
  PencilLine,
  Plus,
  Sparkles,
} from "@/components/icons/iconsax";
import { commands } from "@/bindings";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import {
  Card,
  Field,
  MenuItem,
  MenuLabel,
  MenuRow,
  MenuSeparator,
  Row,
  StyleTag,
} from "@/components/ui/Menu";
import { Switch } from "@/components/ui/Switch";
import { Textarea } from "@/components/ui/Textarea";
import { useCapability } from "@/hooks/useOrganizationContext";
import { useOrganizationStatus } from "@/hooks/useOrganizationStatus";
import { useSettings } from "@/hooks/useSettings";
import { styleColor } from "@/lib/styleColors";
import {
  splitApplications,
  useAutoStyleRules,
  type AutoStyleRule,
} from "./autoStyleRules";
import { FormattingRulesDialog } from "./FormattingRulesDialog";
import { StyleBadge } from "./styleIcons";
import { useStyles, type StyleItem } from "./useStyles";

/** Le Style repris quand l'élève coupe le choix automatique. */
const EVERYDAY = "nova_style_everyday";

/** Les seuls Styles dont Nova connaît un exemple vrai : les siens. */
const EXAMPLES = new Set([
  EVERYDAY,
  "nova_style_course_notes",
  "nova_style_email",
  "nova_style_messages",
  "nova_style_prompt",
  "nova_style_todo",
  "nova_style_notes",
  "nova_style_voice_to_text",
]);

interface Draft {
  /** Vide : un nouveau Style. */
  id?: string;
  name: string;
  prompt: string;
}

type RuleDraft = AutoStyleRule & { index: number | null };

/**
 * Le choix du Style d'écriture : comment Nova rédige une dictée.
 *
 * Une carte montre le Style et un exemple. Un clic ouvre le détail ; le choix
 * se fait là, et il s'applique aussitôt.
 */
export const StylesList: React.FC = () => {
  const { t } = useTranslation();
  const { refreshSettings } = useSettings();
  const { styles, activeId, select } = useStyles();
  const { rules, blocklist, save: saveRules } = useAutoStyleRules();
  // L'organisation peut fermer la création de Styles personnels.
  const canEdit = useCapability("personalStyles");

  const [opened, setOpened] = useState<StyleItem | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [ruleDraft, setRuleDraft] = useState<RuleDraft | null>(null);
  const [showIgnored, setShowIgnored] = useState(false);
  const [showFormatting, setShowFormatting] = useState(false);
  const { session } = useOrganizationStatus();
  const [pendingDelete, setPendingDelete] = useState<StyleItem | null>(null);

  const automatic = activeId === "auto";
  const usable = styles.filter((style) => !style.disabledByOrganization);

  const storeRules = async (
    nextRules: AutoStyleRule[],
    nextBlocklist = blocklist,
  ) => {
    try {
      await saveRules(nextRules, nextBlocklist);
      return true;
    } catch {
      toast.error(t("styles.error.rules"));
      return false;
    }
  };

  const saveDraft = async (next: Draft, applications: string[]) => {
    try {
      let id = next.id;
      if (id) {
        const result = await commands.updatePostProcessPrompt(
          id,
          next.name,
          next.prompt,
        );
        if (result.status !== "ok") throw new Error(result.error);
      } else {
        const result = await commands.addPostProcessPrompt(
          next.name,
          next.prompt,
        );
        if (result.status !== "ok") throw new Error(result.error);
        id = result.data.id;
      }
      await refreshSettings();
      const style = id;
      if (applications.length > 0)
        await storeRules([
          ...rules,
          ...applications.map((application) => ({ application, style })),
        ]);
      // Un Style limité à des applications laisse le choix automatique allumé.
      else if (!next.id) select(style);
      setDraft(null);
    } catch {
      toast.error(t("styles.error.save"));
    }
  };

  const remove = async (id: string) => {
    setPendingDelete(null);
    try {
      const result = await commands.deletePostProcessPrompt(id);
      if (result.status !== "ok") throw new Error(result.error);
      await refreshSettings();
      if (activeId === id) select("auto");
      // Une règle vers un Style effacé ne mènerait nulle part.
      if (rules.some((rule) => rule.style === id))
        await storeRules(rules.filter((rule) => rule.style !== id));
    } catch {
      toast.error(t("styles.error.delete"));
    }
  };

  const nameOf = (id: string) =>
    styles.find((style) => style.id === id)?.name ?? id;

  return (
    <>
      <Card>
        <Row
          icon={Sparkles}
          title={t("styles.auto.title")}
          hint={t("styles.auto.hint")}
        >
          <Switch
            label={t("styles.auto.title")}
            checked={automatic}
            onChange={(on) =>
              select(
                on
                  ? "auto"
                  : ((usable.find((s) => s.id === EVERYDAY) ?? usable[0])?.id ??
                      "auto"),
              )
            }
          />
        </Row>
        {automatic && (
          <MenuRow
            icon={ListFilter}
            title={t("styles.rules.title")}
            value={t("styles.rules.count", { count: rules.length })}
          >
            {(close) => (
              <>
                <MenuLabel>{t("styles.rules.menu")}</MenuLabel>
                {rules.map((rule, index) => (
                  <MenuItem
                    key={`${rule.application}-${index}`}
                    title={rule.application}
                    end={
                      <StyleTag color={styleColor(rule.style)}>
                        {nameOf(rule.style)}
                      </StyleTag>
                    }
                    onClick={() => {
                      close();
                      setRuleDraft({ ...rule, index });
                    }}
                  />
                ))}
                <MenuItem
                  icon={Plus}
                  title={t("styles.rules.add")}
                  onClick={() => {
                    close();
                    setRuleDraft({
                      application: "",
                      style: usable[0]?.id ?? EVERYDAY,
                      index: null,
                    });
                  }}
                />
                <MenuSeparator />
                <MenuItem
                  icon={Ban}
                  title={t("styles.ignored.title")}
                  hint={blocklist.join(", ") || undefined}
                  onClick={() => {
                    close();
                    setShowIgnored(true);
                  }}
                />
              </>
            )}
          </MenuRow>
        )}
        {session && (
          <Row
            icon={PencilLine}
            title={t("organization.formatting.title")}
            hint={t("organization.formatting.description")}
            onClick={() => setShowFormatting(true)}
          />
        )}
      </Card>

      <ul className="mt-[18px] grid grid-cols-[repeat(auto-fill,minmax(min(100%,210px),1fr))] gap-3.5 min-[860px]:grid-cols-3">
        {styles.map((style, index) => (
          <li
            key={style.id}
            className="nova-rise flex"
            style={{ "--i": Math.min(index, 8) } as React.CSSProperties}
          >
            <StyleCard
              style={style}
              active={activeId === style.id}
              onOpen={() => setOpened(style)}
            />
          </li>
        ))}
        {canEdit && (
          <li
            className="nova-rise flex"
            style={{ "--i": 8 } as React.CSSProperties}
          >
            <button
              type="button"
              onClick={() => setDraft({ name: "", prompt: "" })}
              className="nova-press flex min-h-[150px] w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-card border-[1.5px] border-dashed border-hairline-strong text-[15px] font-[610] text-text hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <Plus size={24} aria-hidden="true" />
              {t("settings.postProcessing.prompts.createNew")}
            </button>
          </li>
        )}
      </ul>
      {!canEdit && (
        <p className="mt-4 text-[13px] text-text-secondary">
          {t("styles.personalClosed")}
        </p>
      )}

      {opened && (
        <StyleDialog
          style={opened}
          active={activeId === opened.id}
          canEdit={canEdit}
          onClose={() => setOpened(null)}
          onUse={() => {
            select(opened.id);
            setOpened(null);
          }}
          onEdit={(next) => {
            setOpened(null);
            setDraft(next);
          }}
          onDelete={() => {
            setPendingDelete(opened);
            setOpened(null);
          }}
        />
      )}
      {draft && (
        <DraftDialog
          draft={draft}
          onClose={() => setDraft(null)}
          onSave={saveDraft}
        />
      )}
      {ruleDraft && (
        <RuleDialog
          draft={ruleDraft}
          styles={usable}
          onClose={() => setRuleDraft(null)}
          onSave={(next) => {
            const others = rules.filter((_, i) => i !== ruleDraft.index);
            void storeRules(next ? [...others, next] : others).then(
              (done) => done && setRuleDraft(null),
            );
          }}
        />
      )}
      {showIgnored && (
        <IgnoredDialog
          names={blocklist}
          onClose={() => setShowIgnored(false)}
          onSave={(names) =>
            void storeRules(rules, names).then(
              (done) => done && setShowIgnored(false),
            )
          }
        />
      )}
      {showFormatting && (
        <FormattingRulesDialog onClose={() => setShowFormatting(false)} />
      )}
      {/* Un Style personnel est une consigne rédigée par l'élève : rien ne
          permet de la retrouver après suppression. */}
      <Dialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={t("settings.postProcessing.prompts.deletePrompt")}
        description={pendingDelete?.name}
        closeLabel={t("common.close")}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPendingDelete(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="danger"
              onClick={() => pendingDelete && void remove(pendingDelete.id)}
            >
              {t("common.delete")}
            </Button>
          </>
        }
      />
    </>
  );
};

const StyleCard: React.FC<{
  style: StyleItem;
  active: boolean;
  onOpen: () => void;
}> = ({ style, active, onOpen }) => {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-haspopup="dialog"
      onClick={onOpen}
      className={`nova-glass nova-press flex min-h-[150px] w-full cursor-pointer flex-col rounded-card p-4 text-start hover:-translate-y-[3px] active:scale-[.985] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
        active ? "outline-2 outline-accent" : ""
      }`}
    >
      <span className="flex items-center gap-2.5">
        <StyleBadge id={style.id} />
        <span className="min-w-0 break-words text-[15.5px] font-[640] leading-tight text-text">
          {style.name}
        </span>
      </span>
      {style.description && (
        <span className="mt-2.5 text-[13px] leading-snug text-text-secondary">
          {style.description}
        </span>
      )}
      {style.disabledByOrganization ? (
        <DisabledNotice active={active} />
      ) : (
        EXAMPLES.has(style.id) && (
          <span className="mt-auto block pt-3">
            <span className="block rounded-[13px] bg-inset px-3 py-2 text-[13px] leading-snug text-text">
              <Example text={t(`styles.examples.${style.id}.written`)} />
            </span>
          </span>
        )
      )}
    </button>
  );
};

/** Qui a retiré le Style, et ce que devient une dictée. */
const DisabledNotice: React.FC<{ active: boolean }> = ({ active }) => {
  const { t } = useTranslation();
  return (
    <span
      role="status"
      className="mt-auto flex items-start gap-1.5 rounded-[13px] bg-danger/10 px-3 py-2 text-[13px] font-[560] text-danger"
    >
      <Ban size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>
        {t("styles.disabledByOrganization")}
        {active && (
          <span className="block font-normal">
            {t("styles.disabledByOrganizationHint")}
          </span>
        )}
      </span>
    </span>
  );
};

/** Un exemple court : une ligne par ligne, et le gras entre `**`. */
const Example: React.FC<{ text: string }> = ({ text }) => (
  <>
    {text.split("\n").map((line, index) => (
      <span key={index} className="block min-h-[1em]">
        {line
          .split("**")
          .map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))}
      </span>
    ))}
  </>
);

const StyleDialog: React.FC<{
  style: StyleItem;
  active: boolean;
  canEdit: boolean;
  onClose: () => void;
  onUse: () => void;
  onEdit: (draft: Draft) => void;
  onDelete: () => void;
}> = ({ style, active, canEdit, onClose, onUse, onEdit, onDelete }) => {
  const { t } = useTranslation();
  const personal = style.kind === "personal";
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={
        <span className="flex items-center gap-3">
          <StyleBadge id={style.id} />
          {style.name}
        </span>
      }
      description={style.description || undefined}
      closeLabel={t("common.close")}
      footer={
        <>
          {personal && canEdit && (
            <Button
              variant="danger-ghost"
              className="me-auto"
              onClick={onDelete}
            >
              {t("common.delete")}
            </Button>
          )}
          {canEdit && style.prompt && (
            <Button
              variant="secondary"
              onClick={() =>
                onEdit(
                  personal
                    ? { id: style.id, name: style.name, prompt: style.prompt! }
                    : {
                        name: `${style.name} (${t("settings.postProcessing.prompts.copySuffix")})`,
                        prompt: style.prompt!,
                      },
                )
              }
            >
              {personal
                ? t("settings.postProcessing.prompts.edit")
                : t("styles.copyAndEdit")}
            </Button>
          )}
          <Button
            disabled={active || style.disabledByOrganization}
            onClick={onUse}
          >
            {active ? t("styles.active") : t("styles.use")}
          </Button>
        </>
      }
    >
      {style.disabledByOrganization ? (
        <DisabledNotice active={active} />
      ) : EXAMPLES.has(style.id) ? (
        <div className="flex flex-col gap-4">
          <div>
            <h3 className="mb-1.5 text-[13px] font-[610] text-text-secondary">
              {t("styles.said")}
            </h3>
            <p className="rounded-control bg-inset px-3.5 py-3 text-sm italic leading-relaxed text-text">
              {t(`styles.examples.${style.id}.said`)}
            </p>
          </div>
          <div>
            <h3 className="mb-1.5 text-[13px] font-[610] text-text-secondary">
              {t("styles.written")}
            </h3>
            <p className="rounded-control bg-inset px-3.5 py-3 text-sm leading-relaxed text-text">
              <Example text={t(`styles.examples.${style.id}.written`)} />
            </p>
          </div>
        </div>
      ) : (
        personal && (
          <p className="whitespace-pre-wrap rounded-control bg-inset px-3.5 py-3 text-sm leading-relaxed text-text">
            {style.prompt}
          </p>
        )
      )}
    </Dialog>
  );
};

const DraftDialog: React.FC<{
  draft: Draft;
  onClose: () => void;
  onSave: (draft: Draft, applications: string[]) => Promise<void>;
}> = ({ draft, onClose, onSave }) => {
  const { t } = useTranslation();
  const [name, setName] = useState(draft.name);
  const [prompt, setPrompt] = useState(draft.prompt);
  const [applications, setApplications] = useState("");
  const [saving, setSaving] = useState(false);
  const ready = name.trim() !== "" && prompt.trim() !== "" && !saving;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={
        draft.id ? draft.name : t("settings.postProcessing.prompts.createNew")
      }
      description={t("styles.create.description")}
      closeLabel={t("common.close")}
      closeOnBackdrop={false}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="nova-style" disabled={!ready}>
            {draft.id
              ? t("settings.postProcessing.autoStyle.save")
              : t("settings.postProcessing.prompts.createPrompt")}
          </Button>
        </>
      }
    >
      <form
        id="nova-style"
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          setSaving(true);
          void onSave(
            { id: draft.id, name: name.trim(), prompt: prompt.trim() },
            splitApplications(applications),
          ).finally(() => setSaving(false));
        }}
      >
        <Field label={t("settings.postProcessing.prompts.promptLabel")}>
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t("styles.create.namePlaceholder")}
          />
        </Field>
        <Field label={t("styles.create.how")}>
          <Textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder={t("styles.create.howPlaceholder")}
          />
        </Field>
        <Field label={t("styles.create.where")}>
          <Input
            value={applications}
            onChange={(event) => setApplications(event.target.value)}
            placeholder={t("styles.create.wherePlaceholder")}
          />
        </Field>
      </form>
    </Dialog>
  );
};

const RuleDialog: React.FC<{
  draft: RuleDraft;
  styles: StyleItem[];
  onClose: () => void;
  /** `null` : retirer la règle. */
  onSave: (rule: AutoStyleRule | null) => void;
}> = ({ draft, styles, onClose, onSave }) => {
  const { t } = useTranslation();
  const [application, setApplication] = useState(draft.application);
  const [style, setStyle] = useState(draft.style);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("styles.rules.menu")}
      closeLabel={t("common.close")}
      footer={
        <>
          {draft.index !== null && (
            <Button
              variant="danger-ghost"
              className="me-auto"
              onClick={() => onSave(null)}
            >
              {t("common.delete")}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="nova-rule" disabled={!application.trim()}>
            {t("settings.postProcessing.autoStyle.save")}
          </Button>
        </>
      }
    >
      <form
        id="nova-rule"
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (application.trim())
            onSave({ application: application.trim(), style });
        }}
      >
        <Field label={t("styles.rules.application")}>
          <Input
            value={application}
            onChange={(event) => setApplication(event.target.value)}
            placeholder={t(
              "settings.postProcessing.autoStyle.keywordPlaceholder",
            )}
          />
        </Field>
        <div className="flex flex-wrap gap-2">
          {styles.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={item.id === style}
              onClick={() => setStyle(item.id)}
              className="nova-press flex max-w-full cursor-pointer rounded-[10px] *:rounded-[10px] *:px-2.5 *:py-[5px] aria-pressed:outline-2 aria-pressed:outline-accent focus-visible:outline-2 focus-visible:outline-text"
            >
              <StyleTag color={styleColor(item.id)}>{item.name}</StyleTag>
            </button>
          ))}
        </div>
      </form>
    </Dialog>
  );
};

const IgnoredDialog: React.FC<{
  names: string[];
  onClose: () => void;
  onSave: (names: string[]) => void;
}> = ({ names, onClose, onSave }) => {
  const { t } = useTranslation();
  const [text, setText] = useState(names.join(", "));
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("styles.ignored.title")}
      description={t("styles.ignored.description")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => onSave(splitApplications(text))}>
            {t("settings.postProcessing.autoStyle.save")}
          </Button>
        </>
      }
    >
      <Field label={t("styles.ignored.label")}>
        <Textarea
          variant="compact"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={t("styles.ignored.placeholder")}
        />
      </Field>
    </Dialog>
  );
};

export default StylesList;
