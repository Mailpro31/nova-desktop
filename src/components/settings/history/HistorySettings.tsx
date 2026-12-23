import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  CalendarDays,
  Check,
  Copy,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Square,
  Volume2,
} from "@/components/icons/iconsax";
import { speak, stopSpeaking } from "@/lib/speech";
import { loadReadingComfort } from "@/lib/readingComfort";
import { splitDoubtful } from "@/lib/doubtfulWords";
import { toast } from "sonner";

import { PageHeader } from "../../shell/PageHeader";
import { Button } from "../../ui/Button";
import { Input } from "../../ui/Input";
import { KeyboardShortcut } from "../../ui/KeyboardShortcut";
import { AudioPlayer } from "../../ui/AudioPlayer";
import { HistoryCorrection } from "./HistoryCorrection";
import { HistorySnippet } from "./HistorySnippet";
import { RevisionExport } from "./RevisionExport";
import { RevisionSheetButton } from "./RevisionSheetButton";
import {
  entriesForStyle,
  filterEntries,
  groupByRecency,
  historyStyleLabel,
  type HistoryBucket,
} from "./useHistoryGroups";
import { useSettings } from "../../../hooks/useSettings";
import {
  commands,
  events,
  type HistoryEntry,
  type LLMPrompt,
} from "@/bindings";
import { formatDateTime } from "@/utils/dateFormat";
import { courseAt, courseRuns, type CourseRun } from "@/lib/timetable";
import { useTimetableStore } from "@/stores/timetableStore";
import { styleColor } from "@/lib/styleColors";
import { useOsType } from "@/hooks/useOsType";
import { convertFileSrc } from "@tauri-apps/api/core";
import { readFile } from "@tauri-apps/plugin-fs";

const AUDIO_KEPT_SECONDS = 7 * 24 * 60 * 60;
const BUCKET_LABEL: Record<HistoryBucket, string> = {
  today: "history.group.today",
  yesterday: "history.group.yesterday",
  week: "history.group.week",
  older: "history.group.older",
};

/**
 * Historique — ce que Nova a réellement transcrit.
 *
 * Pas un journal technique : la question est « qu'ai-je dicté récemment ? ».
 * Une liste dense, groupée par proximité temporelle, où l'on parcourt vite.
 *
 * **C'est la seule surface du produit qui montre du contenu dicté**, et
 * uniquement parce que l'utilisateur l'a ouverte volontairement. L'accueil, la
 * barre latérale et la palette n'en montrent nulle part.
 *
 * L'historique est borné par `history_limit` (1000 au maximum) et vit dans une
 * base SQLite locale : tout charger d'un coup est correct, et la recherche se
 * fait donc en mémoire, sans requête serveur ni pagination à trous.
 */
/** Style intégré qui transforme une dictée en prompt pour une IA. */
const PROMPT_STYLE_ID = "nova_style_prompt";

interface HistorySettingsProps {
  /**
   * `history` : toutes les dictées. `prompts` : seulement celles que le Style
   * prompt a écrites — la page « Prompts », pour les retrouver et les
   * réutiliser sans fouiller l'historique.
   */
  variant?: "history" | "prompts";
}

export const HistorySettings: React.FC<HistorySettingsProps> = ({
  variant = "history",
}) => {
  const { t, i18n } = useTranslation();
  const prompts = variant === "prompts";
  const { getSetting } = useSettings();
  const osType = useOsType();
  const styles = (getSetting("post_process_prompts") ?? []) as LLMPrompt[];

  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);

  const shortcut =
    (
      getSetting("bindings") as
        | Record<string, { current_binding?: string }>
        | undefined
    )?.transcribe?.current_binding ?? null;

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

  // L'emploi du temps relié range les dictées par cours ; sans lui, rien ne
  // change.
  const courses = useTimetableStore((state) => state.events);
  const timetableLoaded = useTimetableStore((state) => state.loaded);
  const loadTimetable = useTimetableStore((state) => state.load);
  useEffect(() => {
    if (!timetableLoaded) void loadTimetable();
  }, [timetableLoaded, loadTimetable]);

  const visibleEntries = useMemo(
    () =>
      prompts ? entriesForStyle(entries, styles, PROMPT_STYLE_ID) : entries,
    [prompts, entries, styles],
  );
  const groups = useMemo(
    () =>
      groupByRecency(
        filterEntries(
          visibleEntries,
          query,
          // Le cours et le Style : chercher « E-mail » filtre par Style (n° 23).
          (entry) =>
            [
              courseAt(courses, entry.timestamp)?.summary,
              historyStyleLabel(entry.post_process_prompt, styles),
            ].join(" "),
        ),
      ),
    [visibleEntries, query, courses, styles],
  );
  const runsOf = (list: HistoryEntry[]): CourseRun[] =>
    prompts ? [{ course: null, entries: list }] : courseRuns(list, courses);
  const clock = (seconds: number) =>
    new Intl.DateTimeFormat(i18n.language, { timeStyle: "short" }).format(
      new Date(seconds * 1000),
    );
  const matchCount = groups.reduce((n, g) => n + g.entries.length, 0);

  const remove = async (id: number) => {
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

  return (
    <>
      <PageHeader
        title={prompts ? t("sidebar.prompts") : t("settings.history.title")}
        description={prompts ? t("prompts.subtitle") : t("history.subtitle")}
      />

      {/* La recherche n'apparaît que lorsqu'il y a matière à chercher : un
          champ au-dessus de trois entrées est du décor. */}
      {visibleEntries.length > 8 && (
        <div className="relative mb-[20px]">
          <Search
            size={15}
            strokeWidth={1.75}
            aria-hidden="true"
            className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-text-secondary"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              prompts
                ? t("prompts.searchPlaceholder")
                : t("history.searchPlaceholder")
            }
            aria-label={
              prompts
                ? t("prompts.searchPlaceholder")
                : t("history.searchPlaceholder")
            }
            className="w-full ps-9"
          />
        </div>
      )}

      {loading ? (
        <p className="py-6 text-sm text-text-secondary">
          {t("settings.history.loading")}
        </p>
      ) : visibleEntries.length === 0 ? (
        <div className="py-[48px] text-center">
          <p className="text-sm text-text">
            {prompts ? t("prompts.empty") : t("history.empty")}
          </p>
          {shortcut && (
            <p className="mt-3 flex flex-wrap items-center justify-center gap-2 text-sm text-text-secondary">
              <KeyboardShortcut binding={shortcut} size="sm" />
              <span>{t("home.hero.dictateHint")}</span>
            </p>
          )}
        </div>
      ) : matchCount === 0 ? (
        <p className="py-6 text-sm text-text-secondary">
          {t("history.noMatch", { query })}
        </p>
      ) : (
        <div className="flex flex-col gap-[24px]">
          {groups.map((group) => (
            <section key={group.bucket}>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
                  {t(BUCKET_LABEL[group.bucket])}
                </h2>
                <div className="flex flex-wrap items-center gap-1">
                  <RevisionSheetButton
                    entries={group.entries}
                    section={t(BUCKET_LABEL[group.bucket])}
                  />
                  <RevisionExport
                    entries={group.entries}
                    section={t(BUCKET_LABEL[group.bucket])}
                  />
                </div>
              </div>
              {runsOf(group.entries).map((run) => (
                <div key={`${run.course?.key ?? "none"}-${run.entries[0].id}`}>
                  {run.course && (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-2 pb-1">
                      <h3 className="flex min-w-0 items-baseline gap-2 text-sm font-semibold text-text">
                        <CalendarDays
                          size={14}
                          aria-hidden="true"
                          className="shrink-0 self-center text-text-secondary"
                        />
                        <span className="truncate">{run.course.summary}</span>
                        <span className="shrink-0 text-xs font-normal tabular-nums text-text-secondary">
                          {`${clock(run.course.start)}–${clock(run.course.end)}`}
                        </span>
                      </h3>
                      <div className="flex flex-wrap items-center gap-1">
                        <RevisionSheetButton
                          entries={run.entries}
                          section={run.course.summary}
                          date={run.course.start}
                        />
                        <RevisionExport
                          entries={run.entries}
                          section={run.course.summary}
                          date={run.course.start}
                        />
                      </div>
                    </div>
                  )}
                  <ul>
                    {run.entries.map((entry) => (
                      <HistoryRow
                        key={entry.id}
                        entry={entry}
                        bucket={group.bucket}
                        expanded={expanded === entry.id}
                        onToggle={() =>
                          setExpanded((id) =>
                            id === entry.id ? null : entry.id,
                          )
                        }
                        onDelete={() => void remove(entry.id)}
                        osType={osType}
                        locale={i18n.language}
                        styles={styles}
                      />
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          ))}
        </div>
      )}
    </>
  );
};

interface HistoryRowProps {
  entry: HistoryEntry;
  bucket: HistoryBucket;
  expanded: boolean;
  onToggle: () => void;
  onDelete: () => void;
  osType: string | null;
  locale: string;
  /** Styles configurés, pour retrouver le nom d'un Style à partir de sa consigne. */
  styles: readonly LLMPrompt[];
}

/**
 * Une dictée : heure, texte, actions. Repliée elle tient en trois lignes, ce
 * qui permet d'en parcourir beaucoup ; dépliée elle montre le texte entier, la
 * date, le Style employé et l'audio.
 */
const HistoryRow: React.FC<HistoryRowProps> = ({
  entry,
  bucket,
  expanded,
  onToggle,
  onDelete,
  osType,
  locale,
  styles,
}) => {
  const { t, i18n } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [reading, setReading] = useState(false);
  // Le mot que la voix lit, surligné pour suivre des yeux (1.2).
  const [spoken, setSpoken] = useState<[number, number] | null>(null);

  const text = entry.transcription_text.trim();
  const hasText = text.length > 0;
  // Absent d'une entrée venue d'une version plus ancienne du poste.
  const doubtful = entry.doubtful_words ?? [];
  // L'audio est supprimé après 7 jours (`AUDIO_KEPT_SECONDS`, history.rs).
  const hasRecording = Date.now() / 1000 - entry.timestamp < AUDIO_KEPT_SECONDS;
  // Ce que Nova a collé, quand ce n'est pas mot pour mot ce que l'élève a
  // dit : vérifier la fidélité d'un coup d'œil, sans rouvrir le document.
  const pasted = (entry.post_processed_text ?? "").trim();
  const showPasted = pasted.length > 0 && pasted !== text;

  // Le Style employé est enregistré avec la transcription mais n'était affiché
  // nulle part. C'est la seule métadonnée réellement stockée qui explique
  // pourquoi un texte est rédigé ainsi. Ce qui est stocké est la consigne du
  // Style, pas son nom : on affiche le nom, jamais la consigne.
  const styleName = historyStyleLabel(entry.post_process_prompt, styles);

  const copy = async () => {
    if (!hasText) return;
    await writeText(text);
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
    setRetrying(true);
    try {
      const result = await commands.retryHistoryEntryTranscription(entry.id);
      if (result.status !== "ok") throw new Error(String(result.error));
    } catch {
      toast.error(t("settings.history.retranscribeError"));
    } finally {
      setRetrying(false);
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

  // Dans les tranches récentes, le jour est déjà donné par l'en-tête de
  // section : répéter la date complète à chaque ligne ne dit rien de plus.
  const time =
    bucket === "today" || bucket === "yesterday"
      ? new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(
          new Date(entry.timestamp * 1000),
        )
      : formatDateTime(String(entry.timestamp), locale);

  return (
    <li className="border-b border-hairline last:border-b-0">
      <div className="flex items-start gap-3 py-2.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="min-w-0 flex-1 cursor-pointer px-2 text-start focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
        >
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-xs tabular-nums text-text-secondary">
              {time}
            </span>
            {styleName && (
              // Un badge par Style, son nom écrit dedans : jamais la couleur seule (n° 23).
              <span
                className="rounded-chip px-1.5 text-xs font-medium"
                style={{
                  backgroundColor: styleColor(
                    styles.find((style) => style.name === styleName)?.id ??
                      styleName,
                  ),
                  color: "#1d1d1f",
                }}
              >
                {styleName}
              </span>
            )}
          </span>
          <span
            // `line-clamp` impose son propre `display` : lui adjoindre `block`
            // annulerait la troncature, l'ordre des classes n'y changeant rien.
            className={`mt-0.5 whitespace-pre-wrap break-words text-sm ${
              expanded || spoken ? "block" : "line-clamp-3"
            } ${hasText ? "text-text" : "italic text-text-secondary"}`}
          >
            {retrying
              ? t("settings.history.transcribing")
              : hasText
                ? spoken
                  ? [
                      text.slice(0, spoken[0]),
                      <mark
                        key="spoken"
                        className="rounded-sm bg-accent/30 text-text"
                      >
                        {text.slice(spoken[0], spoken[1])}
                      </mark>,
                      text.slice(spoken[1]),
                    ]
                  : splitDoubtful(text, doubtful).map((part, index) =>
                      part.doubtful ? (
                        // Souligné, pas seulement coloré : la liste écrite suit, dépliée.
                        <mark
                          key={index}
                          className="bg-transparent text-text underline decoration-wavy decoration-danger underline-offset-2"
                        >
                          {part.text}
                        </mark>
                      ) : (
                        part.text
                      ),
                    )
                : t("settings.history.transcriptionFailed")}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-0.5 pe-1">
          <RowAction
            onClick={() => void copy()}
            label={t("settings.history.copyToClipboard")}
            disabled={!hasText || retrying}
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </RowAction>
          <RowAction
            onClick={readAloud}
            label={
              reading
                ? t("settings.history.stopReading")
                : t("settings.history.readAloud")
            }
            disabled={!hasText || retrying}
            active={reading}
          >
            {reading ? <Square size={14} /> : <Volume2 size={15} />}
          </RowAction>
          <RowAction
            onClick={() => void commands.toggleHistoryEntrySaved(entry.id)}
            label={
              entry.saved
                ? t("settings.history.unsave")
                : t("settings.history.save")
            }
            active={entry.saved}
          >
            <Star size={15} fill={entry.saved ? "currentColor" : "none"} />
          </RowAction>
          <RowAction
            onClick={onDelete}
            label={t("settings.history.delete")}
            disabled={retrying}
            danger
          >
            <Trash2 size={15} />
          </RowAction>
        </div>
      </div>

      {expanded && (
        <div className="flex flex-col gap-3 px-2 pb-3">
          {doubtful.length > 0 && (
            <p className="text-sm text-text">
              {t("settings.history.doubtfulWords", {
                words: doubtful.join(", "),
              })}
            </p>
          )}
          {showPasted && (
            <div className="rounded-card border border-hairline px-3 py-2">
              <p className="text-xs font-medium text-text-secondary">
                {t("settings.history.pastedVersion")}
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-text">
                {pasted}
              </p>
            </div>
          )}
          {hasRecording && (
            <>
              <p className="text-xs font-medium text-text-secondary">
                {t("settings.history.replayVoice")}
              </p>
              <AudioPlayer onLoadRequest={loadAudio} className="w-full" />
              <div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={retrying}
                  onClick={() => void retranscribe()}
                >
                  <RotateCcw size={14} strokeWidth={2} aria-hidden="true" />
                  {t("settings.history.retranscribe")}
                </Button>
              </div>
            </>
          )}
          {hasText && (
            <HistoryCorrection
              entryId={entry.id}
              text={text}
              disabled={retrying}
            />
          )}
          {hasText && <HistorySnippet text={text} disabled={retrying} />}
        </div>
      )}
    </li>
  );
};

const RowAction: React.FC<{
  onClick: () => void;
  label: string;
  disabled?: boolean;
  active?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}> = ({ onClick, label, disabled, active, danger, children }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    aria-label={label}
    title={label}
    className={`cursor-pointer rounded-chip p-1.5 transition-colors duration-[140ms] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-35 ${
      active
        ? "text-accent"
        : danger
          ? "text-text-secondary hover:bg-danger/10 hover:text-danger"
          : "text-text-secondary hover:bg-mid-gray/10 hover:text-text"
    }`}
  >
    {children}
  </button>
);

export default HistorySettings;
