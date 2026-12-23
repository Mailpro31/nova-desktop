import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { convertFileSrc } from "@tauri-apps/api/core";
import { readFile } from "@tauri-apps/plugin-fs";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";

import { commands, events, type HistoryEntry } from "@/bindings";
import {
  ArrowLeft,
  CalendarDays,
  Check,
  Copy,
  Download,
  Ellipsis,
  History,
  ListFilter,
  MessageSquarePlus,
  PencilLine,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Star,
  Trash2,
  Volume2,
} from "@/components/icons/iconsax";
import { AppLogo } from "@/components/shared/AppLogo";
import { useOsType } from "@/hooks/useOsType";
import { useSettings } from "@/hooks/useSettings";
import { connectionById, launchFor } from "@/lib/bubble/connections";
import { DEFAULT_APPS, loadBubblePreferences } from "@/lib/bubble/preferences";
import { splitDoubtful } from "@/lib/doubtfulWords";
import { loadReadingComfort } from "@/lib/readingComfort";
import { speak, stopSpeaking } from "@/lib/speech";
import { styleColor } from "@/lib/styleColors";
import { courseAt, courseRuns } from "@/lib/timetable";
import { useOrganizationStore } from "@/stores/organizationStore";
import { useTimetableStore } from "@/stores/timetableStore";
import { PageHeader } from "../../shell/PageHeader";
import { AudioPlayer } from "../../ui/AudioPlayer";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Input } from "../../ui/Input";
import { KeyboardShortcut } from "../../ui/KeyboardShortcut";
import {
  Card,
  IconButton,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Popover,
  SectionLabel,
  StyleTag,
} from "../../ui/Menu";
import { StyleDot } from "../home/StyleRow";
import { useStyles, type StyleItem } from "../post-processing/useStyles";
import { HistoryCorrection } from "./HistoryCorrection";
import { HistorySnippet } from "./HistorySnippet";
import { RevisionExportItems, RevisionSheetItem } from "./RevisionExport";
import {
  dictationText,
  entriesForStyle,
  filterEntries,
  groupByRecency,
  historyStyleLabel,
  splitMatches,
  type HistoryBucket,
} from "./useHistoryGroups";

const AUDIO_KEPT_SECONDS = 7 * 24 * 60 * 60;
/** Assez pour plusieurs jours ; le reste à la demande, la page reste vive. */
const PAGE = 60;
const BUCKET_LABEL: Record<HistoryBucket, string> = {
  today: "history.group.today",
  yesterday: "history.group.yesterday",
  week: "history.group.week",
  older: "history.group.older",
};

/** `all`, `saved`, `courses`, ou l'identifiant d'un Style. */
type Filter = string;

interface Section {
  key: string;
  title: string;
  /** Nom et jour donnés à la fiche et à l'export. */
  name: string;
  date?: number;
  entries: HistoryEntry[];
}

/**
 * Historique — ce que Nova a réellement transcrit.
 *
 * Pas un journal technique : la question est « qu'ai-je dicté récemment ? ».
 * Groupé par proximité temporelle, avec un filtre par Style, par favori ou
 * par cours : les prompts et les notes de cours se retrouvent ici.
 *
 * L'historique est borné par `history_limit` (1000 au maximum) et vit dans une
 * base SQLite locale : tout charger d'un coup est correct, et la recherche se
 * fait donc en mémoire, sans requête serveur ni pagination à trous.
 */
export const HistorySettings: React.FC = () => {
  const { t, i18n } = useTranslation();
  const { getSetting } = useSettings();
  const { styles } = useStyles();
  const prompts = getSetting("post_process_prompts") ?? [];

  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [limit, setLimit] = useState(PAGE);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);

  const shortcut = getSetting("bindings")?.transcribe?.current_binding ?? null;

  const load = useCallback(async () => {
    try {
      // `limit: null` renvoie tout l'historique — voir l'invariant plus haut.
      const result = await commands.getHistoryEntries(null, null);
      if (result.status === "ok") setEntries(result.data.entries);
    } catch (error) {
      console.error("Failed to load history:", error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Mise à jour en direct après une dictée : l'événement existe déjà, aucun
  // sondage n'est ajouté.
  useEffect(() => {
    const unlisten = events.historyUpdatePayload.listen((event) => {
      const payload = event.payload;
      setEntries((prev) => {
        switch (payload.action) {
          case "added":
            return [payload.entry, ...prev];
          case "updated":
            return prev.map((e) =>
              e.id === payload.entry.id ? payload.entry : e,
            );
          case "deleted":
            return prev.filter((e) => e.id !== payload.id);
          case "toggled":
            return prev.map((e) =>
              e.id === payload.id ? { ...e, saved: !e.saved } : e,
            );
        }
      });
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  // L'emploi du temps relié range les dictées par cours.
  const courses = useTimetableStore((state) => state.events);
  const timetableLoaded = useTimetableStore((state) => state.loaded);
  const loadTimetable = useTimetableStore((state) => state.load);
  useEffect(() => {
    if (!timetableLoaded) void loadTimetable();
  }, [timetableLoaded, loadTimetable]);

  // Un Style publié n'a pas de consigne ici : seul son nom est enregistré.
  const named = useMemo(
    () =>
      styles.map(({ id, name, prompt }) => ({
        id,
        name,
        prompt: prompt ?? name,
      })),
    [styles],
  );
  const usedStyles = useMemo(
    () =>
      styles.filter(({ id }) => entriesForStyle(entries, named, id).length > 0),
    [styles, entries, named],
  );

  const format = (options: Intl.DateTimeFormatOptions, seconds: number) =>
    new Intl.DateTimeFormat(i18n.language, options).format(
      new Date(seconds * 1000),
    );

  const found = useMemo(() => {
    const kept =
      filter === "all"
        ? entries
        : filter === "saved"
          ? entries.filter((entry) => entry.saved)
          : filter === "courses"
            ? entries.filter((entry) => courseAt(courses, entry.timestamp))
            : entriesForStyle(entries, named, filter);
    if (!query.trim()) return kept;
    const day = new Intl.DateTimeFormat(i18n.language, { dateStyle: "full" });
    // Le cours, le Style et la date : « E-mail » ou « lundi » trouvent aussi.
    return filterEntries(kept, query, (entry) =>
      [
        courseAt(courses, entry.timestamp)?.summary,
        historyStyleLabel(entry.post_process_prompt, prompts),
        day.format(new Date(entry.timestamp * 1000)),
      ].join(" "),
    );
  }, [entries, filter, query, courses, named, prompts, i18n.language]);

  const sections = useMemo<Section[]>(() => {
    const shown = found.slice(0, limit);
    if (query.trim()) {
      const title = t("history.results", { count: found.length });
      return [{ key: "found", title, name: query.trim(), entries: shown }];
    }
    if (filter === "courses") {
      return courseRuns(shown, courses).map(({ course, entries: list }) => ({
        key: `${course?.key}-${list[0].id}`,
        title: `${course?.summary} · ${format({ weekday: "long", day: "numeric", month: "long" }, course!.start)}, ${format({ timeStyle: "short" }, course!.start)}–${format({ timeStyle: "short" }, course!.end)}`,
        name: course!.summary,
        date: course!.start,
        entries: list,
      }));
    }
    return groupByRecency(shown).map(({ bucket, entries: list }) => ({
      key: bucket,
      title: t(BUCKET_LABEL[bucket]),
      name: t(BUCKET_LABEL[bucket]),
      entries: list,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found, limit, query, filter, courses, t, i18n.language]);

  const remove = async (id: number) => {
    setDeleting(null);
    const previous = entries;
    setEntries((prev) => prev.filter((e) => e.id !== id));
    try {
      const result = await commands.deleteHistoryEntry(id);
      if (result.status !== "ok") throw new Error(String(result.error));
    } catch {
      // Restauration immédiate : la suppression optimiste ne doit pas faire
      // disparaître une entrée qui existe toujours.
      setEntries(previous);
      toast.error(t("settings.history.deleteError"));
    }
  };

  const filters: Array<{ id: Filter; label: string; icon?: typeof Star }> = [
    { id: "all", label: t("history.filter.all"), icon: History },
    ...usedStyles.map(({ id, name }) => ({ id, label: name })),
    { id: "saved", label: t("history.filter.saved"), icon: Star },
  ];
  const byCourse = t("history.filter.courses");
  const filterLabel =
    filter === "courses"
      ? byCourse
      : (filters.find(({ id }) => id === filter)?.label ?? filters[0].label);
  const choose = (id: Filter) => {
    setFilter(id);
    setLimit(PAGE);
  };

  return (
    <>
      <PageHeader
        title={t("settings.history.title")}
        actions={
          entries.length > 0 && (
            <Popover
              label={t("history.filter.title")}
              width={270}
              trigger={(props) => (
                <Button variant="secondary" size="sm" {...props}>
                  <ListFilter size={17} aria-hidden="true" />
                  {filterLabel}
                </Button>
              )}
            >
              {(close) => (
                <>
                  {filters.map(({ id, label, icon }) => (
                    <MenuItem
                      key={id}
                      icon={icon}
                      media={icon ? undefined : <StyleDot id={id} />}
                      title={label}
                      selected={id === filter}
                      onClick={() => {
                        close();
                        choose(id);
                      }}
                    />
                  ))}
                  <MenuSeparator />
                  <MenuItem
                    icon={CalendarDays}
                    title={byCourse}
                    selected={filter === "courses"}
                    onClick={() => {
                      close();
                      choose("courses");
                    }}
                  />
                </>
              )}
            </Popover>
          )
        }
      />

      {entries.length > 0 && (
        <div className="relative">
          <Search
            size={19}
            aria-hidden="true"
            className="pointer-events-none absolute start-3.5 top-1/2 z-10 -translate-y-1/2 text-text-secondary"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(PAGE);
            }}
            placeholder={t("history.searchPlaceholder")}
            aria-label={t("history.searchPlaceholder")}
            className="w-full ps-11"
          />
        </div>
      )}

      {loading ? (
        <p className="py-6 text-sm text-text-secondary">
          {t("settings.history.loading")}
        </p>
      ) : entries.length === 0 ? (
        <Card className="py-10 text-center">
          <div>
            <p className="text-[15px] text-text">{t("history.empty")}</p>
            {shortcut && (
              <p className="mt-3 flex flex-wrap items-center justify-center gap-2 text-sm text-text-secondary">
                <KeyboardShortcut binding={shortcut} size="sm" />
                <span>{t("home.hero.dictateHint")}</span>
              </p>
            )}
          </div>
        </Card>
      ) : found.length === 0 ? (
        <p className="px-1 py-6 text-[15px] text-text-secondary">
          {query.trim()
            ? t("history.noMatch", { query })
            : filter === "courses" && courses.length === 0
              ? t("history.noTimetable")
              : t("history.nothingHere")}
        </p>
      ) : (
        sections.map((section) => (
          <section key={section.key}>
            <div className="flex items-end justify-between gap-3">
              <SectionLabel>{section.title}</SectionLabel>
              {!query.trim() && (
                <Popover
                  label={t("history.export.button")}
                  width={290}
                  trigger={(props) => (
                    <IconButton
                      icon={Download}
                      label={`${t("history.export.button")} : ${section.name}`}
                      className="mb-1"
                      {...props}
                    />
                  )}
                >
                  {(close) => (
                    <>
                      <MenuLabel>{section.title}</MenuLabel>
                      <RevisionSheetItem {...revision(section, close)} />
                      <RevisionExportItems {...revision(section, close)} />
                    </>
                  )}
                </Popover>
              )}
            </div>
            <Card>
              {section.entries.map((entry) => (
                <HistoryRow
                  key={entry.id}
                  entry={entry}
                  query={query}
                  time={format(
                    section.key === "today" ||
                      section.key === "yesterday" ||
                      filter === "courses"
                      ? { timeStyle: "short" }
                      : {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        },
                    entry.timestamp,
                  )}
                  course={
                    filter === "courses"
                      ? undefined
                      : courseAt(courses, entry.timestamp)?.summary
                  }
                  styleName={historyStyleLabel(
                    entry.post_process_prompt,
                    prompts,
                  )}
                  styles={styles}
                  expanded={expanded === entry.id}
                  onToggle={() =>
                    setExpanded((id) => (id === entry.id ? null : entry.id))
                  }
                  onDelete={() => setDeleting(entry.id)}
                />
              ))}
            </Card>
          </section>
        ))
      )}
      {found.length > limit && (
        <div className="mt-5 text-center">
          <Button
            variant="secondary"
            onClick={() => setLimit((now) => now + PAGE)}
          >
            {t("history.showMore")}
          </Button>
        </div>
      )}

      {deleting !== null && (
        <Dialog
          open
          size="md"
          title={t("history.delete.title")}
          description={t("history.delete.body")}
          closeLabel={t("common.close")}
          showCloseButton={false}
          onOpenChange={() => setDeleting(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleting(null)}>
                {t("common.cancel")}
              </Button>
              <Button variant="danger" onClick={() => void remove(deleting)}>
                {t("common.delete")}
              </Button>
            </>
          }
        />
      )}
    </>
  );
};

const revision = (section: Section, onDone: () => void) => ({
  entries: section.entries,
  section: section.name,
  date: section.date,
  onDone,
});

interface HistoryRowProps {
  entry: HistoryEntry;
  query: string;
  time: string;
  course?: string;
  styleName: string | null;
  styles: readonly StyleItem[];
  expanded: boolean;
  onToggle: () => void;
  onDelete: () => void;
}

/**
 * Une dictée : heure, Style, texte, actions. Repliée elle tient en trois
 * lignes ; dépliée elle montre le texte entier, ce qui a été dit, et la voix.
 */
const HistoryRow: React.FC<HistoryRowProps> = ({
  entry,
  query,
  time,
  course,
  styleName,
  styles,
  expanded,
  onToggle,
  onDelete,
}) => {
  const { t, i18n } = useTranslation();
  const osType = useOsType();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<"transcribing" | "restyling" | null>(null);
  const [reading, setReading] = useState(false);
  // Le mot que la voix lit, surligné pour suivre des yeux (1.2).
  const [spoken, setSpoken] = useState<[number, number] | null>(null);
  const [dialog, setDialog] = useState<"correct" | "snippet" | null>(null);

  const text = dictationText(entry);
  const said = entry.transcription_text.trim();
  const hasText = text.length > 0;
  // Absent d'une entrée venue d'une version plus ancienne du poste.
  const doubtful = entry.doubtful_words ?? [];
  // L'audio est supprimé après 7 jours (`AUDIO_KEPT_SECONDS`, history.rs).
  const hasRecording = Date.now() / 1000 - entry.timestamp < AUDIO_KEPT_SECONDS;

  const copy = async () => {
    const result = await commands.copyFormattedText(text);
    if (result.status === "error") {
      toast.error(t("settings.history.copyError"));
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  // La lecture à voix haute : l'aide la mieux établie pour un élève
  // dyslexique qui relit ses notes. Une seule lecture à la fois ; relancer sur
  // une autre dictée arrête la précédente.
  const readAloud = () => {
    if (reading) {
      stopSpeaking();
      setReading(false);
      setSpoken(null);
      return;
    }
    const started = speak(text, {
      uiLanguage: i18n.language,
      rate: loadReadingComfort().speechRate,
      onEnd: () => {
        setReading(false);
        setSpoken(null);
      },
      onWord: (start, end) => setSpoken([start, end]),
    });
    if (started) setReading(true);
    else toast.error(t("settings.history.readAloudUnavailable"));
  };

  const retranscribe = async () => {
    setBusy("transcribing");
    try {
      const result = await commands.retryHistoryEntryTranscription(entry.id);
      if (result.status !== "ok") throw new Error(String(result.error));
    } catch {
      toast.error(t("settings.history.retranscribeError"));
    } finally {
      setBusy(null);
    }
  };

  const restyle = async (styleId: string) => {
    setBusy("restyling");
    try {
      const result = await commands.restyleHistoryEntry(entry.id, styleId);
      if (result.status !== "ok") throw new Error(result.error);
    } catch {
      toast.error(t("history.restyleError"));
    } finally {
      setBusy(null);
    }
  };

  const loadAudio = useCallback(async () => {
    try {
      const result = await commands.getAudioFilePath(entry.file_name);
      if (result.status !== "ok") return null;
      // Sous Linux, le protocole `asset` n'est pas disponible : on relit le
      // fichier et on sert un blob. Comportement d'origine, conservé tel quel.
      if (osType === "linux") {
        const data = await readFile(result.data);
        return URL.createObjectURL(new Blob([data], { type: "audio/wav" }));
      }
      return convertFileSrc(result.data, "asset");
    } catch {
      return null;
    }
  }, [entry.file_name, osType]);

  const styleId = styles.find((style) => style.name === styleName)?.id;

  return (
    <div className="py-3">
      <div className="relative flex items-start gap-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="min-w-0 flex-1 cursor-pointer rounded-chip text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[13px] tabular-nums text-text-secondary">
              {time}
            </span>
            {styleName && (
              <StyleTag color={styleColor(styleId ?? styleName)}>
                {styleName}
              </StyleTag>
            )}
            {course && (
              <span className="min-w-0 truncate text-[13px] text-text-secondary">
                {course}
              </span>
            )}
          </span>
          <span
            // `line-clamp` impose son propre `display` : lui adjoindre `block`
            // annulerait la troncature, l'ordre des classes n'y changeant rien.
            className={`mt-1 whitespace-pre-wrap break-words text-[15px] leading-[1.5] ${
              expanded || spoken ? "block" : "line-clamp-3"
            } ${hasText && !busy ? "text-text" : "text-text-secondary"}`}
          >
            {busy
              ? t(
                  busy === "transcribing"
                    ? "settings.history.transcribing"
                    : "history.restyling",
                )
              : hasText
                ? shownText(text, { spoken, query, doubtful })
                : t("settings.history.transcriptionFailed")}
          </span>
        </button>

        <div className="flex shrink-0 items-center">
          <IconButton
            icon={copied ? Check : Copy}
            label={copied ? t("history.copied") : t("history.copy")}
            disabled={!hasText || busy !== null}
            active={copied}
            onClick={() => void copy()}
          />
          <IconButton
            icon={reading ? Square : Volume2}
            label={
              reading
                ? t("settings.history.stopReading")
                : t("settings.history.readAloud")
            }
            disabled={!hasText || busy !== null}
            active={reading}
            onClick={readAloud}
          />
          <IconButton
            icon={Star}
            label={
              entry.saved
                ? t("settings.history.unsave")
                : t("settings.history.save")
            }
            aria-pressed={entry.saved}
            active={entry.saved}
            className={entry.saved ? "[&_path]:fill-current" : ""}
            onClick={() => void commands.toggleHistoryEntrySaved(entry.id)}
          />
          <Popover
            label={t("bubble.more")}
            width={290}
            trigger={(props) => (
              <IconButton
                icon={Ellipsis}
                label={t("bubble.more")}
                disabled={busy !== null}
                {...props}
              />
            )}
          >
            {(close) => (
              <EntryMenu
                entry={entry}
                text={text}
                styles={styles}
                styleId={styleId}
                section={course ?? styleName ?? t("settings.history.title")}
                close={close}
                onDialog={setDialog}
                onRestyle={(id) => void restyle(id)}
                onDelete={onDelete}
              />
            )}
          </Popover>
        </div>
      </div>

      {expanded && (
        <div className="nova-rise mt-3 flex flex-col gap-3 rounded-control bg-hover px-3.5 py-3 text-sm">
          {doubtful.length > 0 && (
            <p className="text-text">
              {t("settings.history.doubtfulWords", {
                words: doubtful.join(", "),
              })}
            </p>
          )}
          {said !== text && (
            <div>
              <p className="text-[13px] font-[610] text-text-secondary">
                {t("history.said")}
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words leading-relaxed text-text">
                {said}
              </p>
            </div>
          )}
          {hasRecording ? (
            <div>
              <p className="mb-1.5 text-[13px] font-[610] text-text-secondary">
                {t("settings.history.replayVoice")}
              </p>
              <div className="flex items-center gap-3">
                <AudioPlayer
                  onLoadRequest={loadAudio}
                  className="min-w-0 flex-1"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void retranscribe()}
                >
                  <RotateCcw size={15} aria-hidden="true" />
                  {t("settings.history.retranscribe")}
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-text-secondary">{t("history.audioGone")}</p>
          )}
        </div>
      )}

      {dialog === "correct" && (
        <HistoryCorrection
          entryId={entry.id}
          text={text}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "snippet" && (
        <HistorySnippet text={text} onClose={() => setDialog(null)} />
      )}
    </div>
  );
};

/** Un seul repère à la fois : la voix, sinon la recherche, sinon les doutes. */
function shownText(
  text: string,
  marks: {
    spoken: [number, number] | null;
    query: string;
    doubtful: string[];
  },
): React.ReactNode {
  const { spoken, query, doubtful } = marks;
  if (spoken) {
    return (
      <>
        {text.slice(0, spoken[0])}
        <mark className="rounded-[4px] bg-accent/30 text-text">
          {text.slice(spoken[0], spoken[1])}
        </mark>
        {text.slice(spoken[1])}
      </>
    );
  }
  if (query.trim()) {
    return splitMatches(text, query).map((part, index) =>
      part.match ? (
        <mark
          key={index}
          className="rounded-[4px] bg-[#ffe08a] px-0.5 text-[#0e1628]"
        >
          {part.text}
        </mark>
      ) : (
        part.text
      ),
    );
  }
  return splitDoubtful(text, doubtful).map((part, index) =>
    part.doubtful ? (
      // Souligné, pas seulement coloré : la liste écrite suit, dépliée.
      <mark
        key={index}
        className="bg-transparent text-text underline decoration-danger decoration-wavy underline-offset-2"
      >
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
}

/** Le menu « … » d'une dictée ; Style et export s'ouvrent à la même place. */
const EntryMenu: React.FC<{
  entry: HistoryEntry;
  text: string;
  styles: readonly StyleItem[];
  styleId?: string;
  section: string;
  close: () => void;
  onDialog: (dialog: "correct" | "snippet") => void;
  onRestyle: (styleId: string) => void;
  onDelete: () => void;
}> = ({
  entry,
  text,
  styles,
  styleId,
  section,
  close,
  onDialog,
  onRestyle,
  onDelete,
}) => {
  const { t } = useTranslation();
  const connected = useOrganizationStore((state) => state.session !== null);
  const [page, setPage] = useState<"main" | "style" | "export">("main");
  const revising = {
    entries: [entry],
    section,
    date: entry.timestamp,
    onDone: close,
  };

  if (page !== "main") {
    return (
      <>
        <MenuItem
          icon={ArrowLeft}
          title={t(page === "style" ? "history.restyle" : "history.exportOne")}
          onClick={() => setPage("main")}
        />
        <MenuSeparator />
        {page === "export" ? (
          <RevisionExportItems {...revising} />
        ) : (
          styles
            .filter((style) => !style.disabledByOrganization)
            .map((style) => (
              <MenuItem
                key={style.id}
                media={<StyleDot id={style.id} />}
                title={style.name}
                selected={style.id === styleId}
                onClick={() => {
                  close();
                  onRestyle(style.id);
                }}
              />
            ))
        )}
      </>
    );
  }

  const notes =
    connectionById(loadBubblePreferences().apps.notes) ??
    connectionById(DEFAULT_APPS.notes)!;
  const sendToNotes = async () => {
    close();
    const result = await commands.copyFormattedText(text);
    if (result.status === "error") {
      toast.error(t("settings.history.copyError"));
      return;
    }
    toast.success(t("bubble.pasted", { app: notes.name }));
    await openUrl(launchFor(notes, text, "", "fr").url);
  };
  const open = (dialog: "correct" | "snippet") => {
    close();
    onDialog(dialog);
  };

  return (
    <>
      {text && (
        <>
          <MenuItem
            icon={PencilLine}
            title={t("settings.history.correction.start")}
            onClick={() => open("correct")}
          />
          {connected && (
            <MenuItem
              icon={Sparkles}
              title={t("history.restyle")}
              onClick={() => setPage("style")}
            />
          )}
          <MenuItem
            media={<AppLogo connection={notes} size={19} />}
            title={t("bubble.saveTo", { app: notes.name })}
            onClick={() => void sendToNotes()}
          />
          <RevisionSheetItem {...revising} />
          <MenuItem
            icon={Download}
            title={t("history.exportOne")}
            onClick={() => setPage("export")}
          />
          {connected && (
            <MenuItem
              icon={MessageSquarePlus}
              title={t("settings.history.snippet.start")}
              onClick={() => open("snippet")}
            />
          )}
          <MenuSeparator />
        </>
      )}
      <MenuItem
        icon={Trash2}
        title={t("common.delete")}
        danger
        onClick={() => {
          close();
          onDelete();
        }}
      />
    </>
  );
};

export default HistorySettings;
