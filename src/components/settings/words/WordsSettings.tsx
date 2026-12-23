import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import {
  ArrowUpRight,
  BookA,
  CalendarDays,
  Download,
  FileText,
  ImageIcon,
  Mic,
  Plus,
  Upload,
  X,
} from "@/components/icons/iconsax";
import { commands } from "@/bindings";
import { PageHeader } from "@/components/shell/PageHeader";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Card, Field, Row, Segment } from "@/components/ui/Menu";
import { Textarea } from "@/components/ui/Textarea";
import { useOrganizationWording } from "@/hooks/useOrganizationWording";
import {
  OrganizationApi,
  campusErrorText,
  type OrganizationSharedDictEntry,
  type OrganizationVocabularyResponse,
} from "@/lib/organizationApi";
import { loadOrganizationSession } from "@/lib/organizationSession";
import {
  imageExtension,
  isTextFile,
  SNIPPET_IMAGE_MAX_MB,
  SNIPPET_MAX_LENGTH,
  snippetPreview,
  toBase64,
} from "./snippets";
import { groupWords, saveWord, type Word, type WordKind } from "./wordList";

type Filter = "all" | WordKind;

const NO_WORDS: OrganizationVocabularyResponse = {
  shared: [],
  personal: [],
  snippets: [],
};

/**
 * « Mes mots » : ce que l'élève dit, et ce que Nova écrit.
 *
 * Le vocabulaire (un terme bien orthographié) et les raccourcis (un texte
 * inséré) restent deux listes sur le serveur ; ici, une seule.
 */
export const WordsSettings: React.FC = () => {
  const { t } = useTranslation();
  const word = useOrganizationWording();
  const [vocabulary, setVocabulary] = useState(NO_WORDS);
  const [state, setState] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  const [filter, setFilter] = useState<Filter>("all");
  const [edited, setEdited] = useState<Word | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const [showShared, setShowShared] = useState(false);

  const showError = useCallback(
    (error: unknown) => {
      console.error("Vocabulary request failed:", error);
      const message = campusErrorText(error, t("organization.errors.network"));
      if (message) toast.error(message);
    },
    [t],
  );

  /** Une demande au serveur de l'école, puis la liste à jour. */
  const run = useCallback(
    async (action?: (api: OrganizationApi) => Promise<unknown>) => {
      const session = await loadOrganizationSession();
      if (!session) return false;
      const api = new OrganizationApi(session.server_url);
      let done = true;
      try {
        await action?.(api);
      } catch (error) {
        done = false;
        showError(error);
      }
      try {
        const data = await api.getVocabulary();
        setState("ready");
        setVocabulary({
          shared: data.shared ?? [],
          personal: data.personal ?? [],
          snippets: data.snippets ?? [],
        });
      } catch (error) {
        // À l'ouverture, la page elle-même dit que la liste manque.
        if (done && action) showError(error);
        done = false;
      }
      return done;
    },
    [showError],
  );

  const load = useCallback(async () => {
    if (!(await run())) setState("failed");
  }, [run]);

  useEffect(() => {
    void load();
  }, [load]);

  const words = useMemo(() => groupWords(vocabulary), [vocabulary]);
  const shown = words.filter(
    (item) => filter === "all" || item.kind === filter,
  );

  return (
    <>
      <PageHeader
        title={t("words.title")}
        description={t("words.subtitle")}
        actions={
          <>
            <Button variant="secondary" onClick={() => setImporting(true)}>
              <Upload size={17} aria-hidden="true" />
              {t("words.import.open")}
            </Button>
            <Button onClick={() => setEdited("new")}>
              <Plus size={17} aria-hidden="true" />
              {t("words.add")}
            </Button>
          </>
        }
      />

      <Segment<Filter>
        label={t("words.filter.label")}
        options={[
          { value: "all", label: t("words.filter.all") },
          { value: "word", label: t("words.filter.word") },
          { value: "snippet", label: t("words.filter.snippet") },
        ]}
        value={filter}
        onChange={setFilter}
      />

      {shown.length > 0 && (
        <Card className="mt-4">
          {shown.map((item) => (
            <Row
              key={item.key}
              title={<WordLine item={item} />}
              value={item.learned ? t("words.learned") : undefined}
              onClick={() => setEdited(item)}
            />
          ))}
        </Card>
      )}
      {state === "failed" && (
        <div className="mt-6 flex flex-col items-center gap-3 text-center text-[15px] text-text-secondary">
          <p role="alert">{t("structuredNotes.errorOffline")}</p>
          <Button variant="secondary" onClick={() => void load()}>
            {t("organizationOnboarding.retry")}
          </Button>
        </div>
      )}
      {state === "ready" && shown.length === 0 && (
        <p className="mt-6 text-center text-[15px] text-text-secondary">
          {t("words.empty")}
        </p>
      )}

      {vocabulary.shared.length > 0 && (
        <Card className="mt-4">
          <Row
            icon={BookA}
            title={word("sharedWords")}
            value={t("words.sharedCount", { count: vocabulary.shared.length })}
            onClick={() => setShowShared(true)}
          />
        </Card>
      )}

      {edited !== null && (
        <WordDialog
          item={edited === "new" ? null : edited}
          defaultKind={filter === "snippet" ? "snippet" : "word"}
          onClose={() => setEdited(null)}
          onSave={(next) =>
            run((api) => saveWord(api, edited === "new" ? null : edited, next))
          }
          onDelete={(item) => run((api) => saveWord(api, item, null))}
        />
      )}
      {importing && (
        <ImportDialog
          onClose={() => setImporting(false)}
          run={run}
          onError={showError}
        />
      )}
      <SharedDialog
        open={showShared}
        title={word("sharedWords")}
        words={vocabulary.shared}
        onClose={() => setShowShared(false)}
      />
    </>
  );
};

const WordLine: React.FC<{ item: Word }> = ({ item }) => {
  const text = snippetPreview(item.text);
  const said = item.ways.filter((way) => way !== item.text);
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      {said.length > 0 && (
        <>
          <span className="min-w-0 truncate text-text-secondary">
            {said.map((way) => `« ${way} »`).join(" · ")}
          </span>
          <ArrowUpRight
            size={15}
            aria-hidden="true"
            className="shrink-0 text-text-secondary rtl:-scale-x-100"
          />
        </>
      )}
      <span className="min-w-0 truncate font-[610]">{text}</span>
    </span>
  );
};

const WordDialog: React.FC<{
  item: Word | null;
  defaultKind: WordKind;
  onClose: () => void;
  onSave: (next: Pick<Word, "kind" | "ways" | "text">) => Promise<boolean>;
  onDelete: (item: Word) => Promise<boolean>;
}> = ({ item, defaultKind, onClose, onSave, onDelete }) => {
  const { t } = useTranslation();
  const [kind, setKind] = useState<WordKind>(item?.kind ?? defaultKind);
  const [ways, setWays] = useState<string[]>(item?.ways ?? []);
  const [way, setWay] = useState("");
  const [text, setText] = useState(item?.text ?? "");
  const [busy, setBusy] = useState(false);
  const wayInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // « Dire le mot » passe par la dictée, qui finit par un point.
  const typed = way.trim().replace(/[.…]+$/, "");
  const allWays = typed && !ways.includes(typed) ? [...ways, typed] : ways;
  const written = text.trim() || (kind === "word" ? (allWays[0] ?? "") : "");
  const ready = allWays.length > 0 && written !== "";

  const finish = async (action: Promise<boolean>) => {
    setBusy(true);
    const done = await action;
    setBusy(false);
    if (done) onClose();
  };

  const append = (value: string) => {
    setKind("snippet");
    setText((current) =>
      current.trim() ? `${current.trimEnd()} ${value}` : value,
    );
  };

  // Une image reste sur ce poste : le raccourci n'en porte que le repère.
  // Le contenu d'un fichier texte devient le texte à écrire.
  const importFile = async (file: File | undefined) => {
    if (!file) return;
    const extension = imageExtension(file.name, file.type);
    if (extension) {
      if (file.size > SNIPPET_IMAGE_MAX_MB * 1024 * 1024) {
        toast.error(
          t("organization.snippets.imageTooLarge", {
            max: SNIPPET_IMAGE_MAX_MB,
          }),
        );
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const digest = new Uint8Array(
        await crypto.subtle.digest("SHA-256", bytes),
      );
      const hash = Array.from(digest.slice(0, 16), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      const saved = await commands.saveSnippetImage(
        `${hash}.${extension}`,
        toBase64(bytes),
      );
      if (saved.status === "ok") append(saved.data);
      else toast.error(t("organization.snippets.imageFailed"));
      return;
    }
    if (!isTextFile(file.name, file.type)) {
      toast.error(t("organization.snippets.fileNotText"));
      return;
    }
    const content = (await file.text()).replace(/\r\n/g, "\n").trim();
    if (content.length > SNIPPET_MAX_LENGTH) {
      toast.error(
        t("organization.snippets.fileTooLong", { max: SNIPPET_MAX_LENGTH }),
      );
      return;
    }
    setKind("snippet");
    setText(content);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={item ? snippetPreview(item.text) : t("words.dialog.title")}
      description={item ? undefined : t("words.dialog.description")}
      closeLabel={t("common.close")}
      initialFocusRef={item ? undefined : wayInput}
      footer={
        <>
          {item && (
            <Button
              variant="danger-ghost"
              className="me-auto"
              disabled={busy}
              onClick={() => void finish(onDelete(item))}
            >
              {t("common.delete")}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="nova-word" disabled={!ready || busy}>
            {item ? t("words.dialog.save") : t("words.dialog.add")}
          </Button>
        </>
      }
    >
      <form
        id="nova-word"
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && !busy)
            void finish(onSave({ kind, ways: allWays, text: written }));
        }}
      >
        {!item && (
          <Segment<WordKind>
            label={t("words.filter.label")}
            options={[
              { value: "word", label: t("words.dialog.word") },
              { value: "snippet", label: t("words.dialog.snippet") },
            ]}
            value={kind}
            onChange={setKind}
          />
        )}
        {item ? (
          <div className="flex flex-col gap-2">
            <Field label={t("words.dialog.ways")}>
              <Input
                ref={wayInput}
                value={way}
                maxLength={200}
                onChange={(event) => setWay(event.target.value)}
                placeholder={t("words.dialog.wayPlaceholder")}
              />
            </Field>
            <div className="flex flex-wrap gap-1.5">
              {ways.map((known) => (
                <button
                  key={known}
                  type="button"
                  aria-label={t("words.dialog.removeWay", { way: known })}
                  onClick={() => setWays(ways.filter((w) => w !== known))}
                  className="nova-press inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-inset px-3 py-1.5 text-[13px] font-[560] text-text hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {known}
                  <X size={13} aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <Field label={t("words.dialog.said")}>
            <Input
              ref={wayInput}
              value={way}
              maxLength={200}
              onChange={(event) => setWay(event.target.value)}
              placeholder={
                kind === "word"
                  ? t("words.dialog.saidWord")
                  : t("words.dialog.saidSnippet")
              }
            />
          </Field>
        )}
        <Field label={t("words.dialog.written")}>
          {kind === "word" ? (
            <Input
              value={text}
              maxLength={500}
              onChange={(event) => setText(event.target.value)}
              placeholder={t("words.dialog.writtenWord")}
            />
          ) : (
            <Textarea
              variant="compact"
              rows={3}
              maxLength={SNIPPET_MAX_LENGTH}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                void importFile(event.dataTransfer.files?.[0]);
              }}
              placeholder={t("words.dialog.writtenSnippet")}
            />
          )}
        </Field>
        {(!item || kind === "snippet") && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              type="button"
              onClick={() => append("{date}")}
            >
              <CalendarDays size={16} aria-hidden="true" />
              {t("words.dialog.date")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              onClick={() => fileInput.current?.click()}
            >
              <ImageIcon size={16} aria-hidden="true" />
              {t("words.dialog.file")}
            </Button>
            {!item && (
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onClick={() => {
                  // La dictée colle dans le champ qui a le curseur.
                  wayInput.current?.focus();
                  void commands.triggerTranscription("transcribe");
                }}
              >
                <Mic size={16} aria-hidden="true" />
                {t("words.dialog.say")}
              </Button>
            )}
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp,.txt,.md,.markdown,.csv,.tsv,.html,.htm,.json,.tex,text/*"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                void importFile(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </div>
        )}
      </form>
    </Dialog>
  );
};

const ImportDialog: React.FC<{
  onClose: () => void;
  run: (action: (api: OrganizationApi) => Promise<unknown>) => Promise<boolean>;
  onError: (error: unknown) => void;
}> = ({ onClose, run, onError }) => {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  // Les termes proposés ; l'élève décoche ceux qu'il écarte.
  const [found, setFound] = useState<string[] | null>(null);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const documentInput = useRef<HTMLInputElement>(null);
  const csvInput = useRef<HTMLInputElement>(null);

  const withApi = async (action: (api: OrganizationApi) => Promise<void>) => {
    const session = await loadOrganizationSession();
    if (!session) return;
    setBusy(true);
    try {
      await action(new OrganizationApi(session.server_url));
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  };

  // Un PDF, un Word ou un PowerPoint part tel quel : le serveur en lit le texte.
  const analyze = (file: File) =>
    withApi(async (api) => {
      const content = new Uint8Array(await file.arrayBuffer());
      const terms = (await api.analyzeDocument(content, file.name)).terms ?? [];
      if (terms.length === 0) {
        toast.info(t("organization.dictionary.analyzeEmpty"));
        return;
      }
      setFound(terms);
      setKept(new Set(terms));
    });

  const importCsv = async (file: File) => {
    setBusy(true);
    const done = await run(async (api) => {
      const { imported } = await api.importDictionary(await file.text());
      toast.success(
        t("organization.dictionary.importSuccess", { count: imported }),
      );
    });
    setBusy(false);
    if (done) onClose();
  };

  const exportCsv = () =>
    withApi(async (api) => {
      const url = URL.createObjectURL(
        new Blob([await api.exportDictionary()], {
          type: "text/csv;charset=utf-8;",
        }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "dictionnaire_nova.csv";
      link.click();
      URL.revokeObjectURL(url);
    });

  const addKept = async () => {
    setBusy(true);
    const done = await run(async (api) => {
      for (const term of kept) await api.addDictionaryEntry(term, term);
      toast.success(
        t("organization.dictionary.analyzeSuccess", { count: kept.size }),
      );
    });
    setBusy(false);
    if (done) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("words.import.title")}
      description={t("words.import.description")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.close")}
          </Button>
          {found && (
            <Button
              disabled={kept.size === 0 || busy}
              onClick={() => void addKept()}
            >
              {t("organization.dictionary.addKept", { count: kept.size })}
            </Button>
          )}
        </>
      }
    >
      {found ? (
        <fieldset>
          <legend className="mb-2 text-sm font-[610] text-text">
            {t("organization.dictionary.foundTerms")}
          </legend>
          <div className="flex flex-wrap gap-2">
            {found.map((term) => (
              <label
                key={term}
                className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-inset px-3 py-1.5 text-sm text-text hover:bg-hover"
              >
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={kept.has(term)}
                  onChange={() => {
                    const next = new Set(kept);
                    if (!next.delete(term)) next.add(term);
                    setKept(next);
                  }}
                />
                {term}
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <Card>
          <Row
            icon={FileText}
            title={t("words.import.document")}
            hint={
              busy
                ? t("organization.dictionary.analyzing")
                : t("words.import.documentHint")
            }
            disabled={busy}
            onClick={() => documentInput.current?.click()}
          />
          <Row
            icon={Upload}
            title={t("words.import.csv")}
            hint={t("words.import.csvHint")}
            disabled={busy}
            onClick={() => csvInput.current?.click()}
          />
          <Row
            icon={Download}
            title={t("words.import.export")}
            disabled={busy}
            onClick={() => void exportCsv()}
          />
        </Card>
      )}
      <input
        ref={documentInput}
        type="file"
        accept=".pdf,.docx,.pptx,.txt,.md"
        className="hidden"
        data-testid="words-document"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void analyze(file);
        }}
      />
      <input
        ref={csvInput}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void importCsv(file);
        }}
      />
    </Dialog>
  );
};

const SharedDialog: React.FC<{
  open: boolean;
  title: string;
  words: OrganizationSharedDictEntry[];
  onClose: () => void;
}> = ({ open, title, words, onClose }) => {
  const { t } = useTranslation();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={title}
      description={t("organization.dictionary.sharedDescription")}
      closeLabel={t("common.close")}
    >
      <ul className="flex flex-wrap gap-2">
        {words.map((entry) => (
          <li
            key={entry.id}
            className="rounded-full bg-inset px-3 py-1.5 text-sm text-text"
          >
            {entry.replacement && entry.replacement !== entry.term && (
              <span className="text-text-secondary">{`« ${entry.term} » `}</span>
            )}
            {entry.replacement || entry.term}
          </li>
        ))}
      </ul>
    </Dialog>
  );
};

export default WordsSettings;
