import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  ArrowLeft,
  Ban,
  BookOpenText,
  Check,
  Copy,
  CornerDownLeft,
  Ellipsis,
  ListCollapse,
  Loader2,
  Maximize,
  MessageSquareText,
  Mic,
  Minimize,
  PencilLine,
  Plus,
  Replace,
  Search,
  Sparkles,
  Square,
  Volume2,
  X,
  type IconType,
} from "@/components/icons/iconsax";

import { commands, type TargetWindow } from "@/bindings";
import { AppLogo } from "@/components/shared/AppLogo";
import {
  IconButton,
  MenuItem,
  MenuLabel,
  MenuSeparator,
} from "@/components/ui/Menu";
import {
  NOVA_ACTION_DEFS,
  translateInstruction,
  translationTarget,
} from "@/lib/bubble/actions";
import {
  CONNECTIONS,
  GROUP_ROWS,
  connectionById,
  fits,
  launchFor,
  type Connection,
} from "@/lib/bubble/connections";
import {
  CHOSEN_GROUPS,
  countHabit,
  loadBubblePreferences,
} from "@/lib/bubble/preferences";
import {
  NOVA_ACTIONS,
  suggest,
  traits,
  type NovaActionId,
} from "@/lib/bubble/suggest";
import { boldTerms, spokenText } from "@/lib/answerLayout";
import { TRANSLATION_LANGUAGES } from "@/lib/commands/catalog";
import {
  clientCommandMessage,
  commandMessage,
  serverFailure,
  type CommandMessage,
} from "@/lib/commands/errors";
import { OrganizationApi } from "@/lib/organizationApi";
import { loadReadingComfort, textZoom } from "@/lib/readingComfort";
import { speak, stopSpeaking } from "@/lib/speech";

// La pastille n'affiche aucune réponse : le moteur Markdown n'arrive qu'à la
// première action, pendant que le serveur travaille. Il est prêt avant la
// réponse : l'afficher en deux temps changeait la taille en pleine animation.
let AnswerText:
  | typeof import("@/components/shared/AnswerText").default
  | undefined;
const loadMarkdown = async () => {
  AnswerText ??= (await import("@/components/shared/AnswerText")).default;
};

/**
 * Environ deux pages : borne le coût d'une action. Le poste coupe aussi la
 * sélection à 20 000 signes : au-delà, « Remplacer » effacerait la fin.
 */
const MAX_NOVA_CHARS = 6_000;

interface Selection {
  text: string;
  editable: boolean;
  target: TargetWindow;
}

/** Ce qui est demandé à Nova : une action, ou la consigne de l'élève. */
interface Job {
  icon: IconType;
  title: string;
  instruction: string;
  /** La question à poser à une autre IA, avec le même texte. */
  prompt: string;
  /** Le résultat réécrit la sélection : « Remplacer » a un sens. */
  rewrites: boolean;
}

type View =
  | { name: "pill" }
  | { name: "more" }
  | { name: "apps" }
  | { name: "ask" }
  | { name: "languages"; all: boolean; from: "pill" | "more" }
  | { name: "running"; job: Job }
  | {
      name: "result";
      job: Job;
      result: string;
      /** « Remplacer » refusé : le résultat reste affiché, donc copiable. */
      replaceError?: CommandMessage;
    }
  | { name: "error"; job: Job; message: CommandMessage }
  | { name: "pasted"; app: string };

/** Les vues qui restent à l'écran quand l'élève clique ailleurs ou tape. */
const PINNED: View["name"][] = ["ask", "running", "result", "error"];

const FIRST_LANGUAGES = ["en", "es", "de", "it", "ar"];
const IDEAS = [
  { id: "polite", icon: PencilLine },
  { id: "points", icon: ListCollapse },
  { id: "answer", icon: MessageSquareText },
] as const;

/**
 * La bulle de sélection.
 *
 * Une pastille de trois actions choisies pour le texte (`suggest`), plus Lire
 * et « Plus ». Un clic sur une action de Nova affiche la réponse dans la bulle,
 * un clic sur une application l'ouvre avec le texte. La fenêtre prend la
 * taille de son contenu (`selectionBubbleLayout`) et ne prend le focus que
 * pour écrire une consigne (vue « ask »).
 */
export const SelectionBubble: React.FC = () => {
  const { t, i18n } = useTranslation();
  const [selection, setSelection] = useState<Selection | null>(null);
  const [view, setView] = useState<View>({ name: "pill" });
  const [speaking, setSpeaking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [question, setQuestion] = useState("");
  // Gardé d'une réponse à l'autre : qui lit en grand veut lire en grand.
  const [large, setLarge] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Une réponse arrivée après une nouvelle sélection ne doit pas s'afficher.
  const request = useRef(0);

  useEffect(() => {
    const show = listen<Selection>("selection-bubble-show", (event) => {
      request.current += 1;
      stopSpeaking();
      setSpeaking(false);
      setCopied(false);
      setQuestion("");
      fitToScreen();
      setSelection(event.payload);
      setView({ name: "pill" });
    });
    const hide = listen("selection-bubble-hide", () => {
      request.current += 1;
      stopSpeaking();
      setSpeaking(false);
      setSelection(null);
    });
    return () => {
      void show.then((off) => off());
      void hide.then((off) => off());
    };
  }, []);

  // La fenêtre suit la taille de son contenu : à chaque nouvelle sélection ou
  // vue (le point d'ancrage change), puis à chaque changement de taille (une
  // police chargée après coup, une réponse plus longue).
  useLayoutEffect(() => {
    const element = box.current;
    if (!selection || !element) return;
    const pinned = PINNED.includes(view.name);
    let last = "";
    const layout = () => {
      const rect = element.getBoundingClientRect();
      // L'observateur se déclenche aussi à l'abonnement : même taille, rien à déplacer.
      const size = `${Math.ceil(rect.width)}x${Math.ceil(rect.height)}`;
      if (size === last) return;
      last = size;
      return commands.selectionBubbleLayout(
        Math.ceil(rect.width),
        Math.ceil(rect.height),
        pinned,
      );
    };
    // Windows redimensionne la fenêtre pendant plusieurs images : le mouvement
    // attend qu'elle soit prête, sinon il saute son début.
    const moves = element.getAnimations({ subtree: true });
    moves.forEach((move) => move.pause());
    const play = () =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => moves.forEach((move) => move.play())),
      );
    void Promise.resolve(layout()).then(play, play);
    const observer = new ResizeObserver(() => void layout());
    observer.observe(element);
    return () => observer.disconnect();
  }, [selection, view, large]);

  // La consigne se tape : la bulle prend le clavier, puis le rend à
  // l'application de l'élève. Cliquer ailleurs pendant ce temps la ferme.
  const asking = view.name === "ask";
  useEffect(() => {
    if (!asking) return;
    void commands.selectionBubbleFocus(true);
    let left = false;
    const blur = () => {
      // Le clavier est rendu exprès quand la vue change : ce n'est pas un départ.
      if (!left) void commands.selectionBubbleHide();
    };
    window.addEventListener("blur", blur);
    return () => {
      left = true;
      window.removeEventListener("blur", blur);
      void commands.selectionBubbleFocus(false);
    };
  }, [asking]);

  useEffect(() => {
    if (view.name !== "pasted") return;
    const timer = window.setTimeout(
      () => void commands.selectionBubbleHide(),
      2600,
    );
    return () => window.clearTimeout(timer);
  }, [view]);

  if (!selection) return null;
  const { text } = selection;
  const unchanged =
    view.name === "result" && view.job.rewrites && view.result === text.trim();
  const ui = i18n.language;

  const preferences = loadBubblePreferences();
  const preferredAi =
    connectionById(preferences.apps.ai) ?? connectionById("lechat")!;
  const preferredNotes =
    connectionById(preferences.apps.notes) ?? connectionById("onenote")!;
  const usable = (c: Connection | undefined): c is Connection =>
    !!c && !preferences.hidden.includes(c.id) && fits(c, text);

  const runNova = async (job: Job) => {
    if (text.length > MAX_NOVA_CHARS) {
      setView({ name: "error", job, message: clientCommandMessage("tooLong") });
      return;
    }
    const markdown = loadMarkdown().catch((error) =>
      console.error("Failed to load the Markdown view:", error),
    );
    const id = ++request.current;
    setCopied(false);
    setView({ name: "running", job });
    try {
      // Le serveur et le jeton de l'école sont joints côté Rust.
      const response = await new OrganizationApi("").executeCommand(
        job.instruction,
        text,
      );
      await markdown;
      if (id !== request.current) return;
      const answer = response.text?.trim() ?? "";
      // Un texte à remplacer reste celui de l'élève : aucune marque ajoutée.
      const result = job.rewrites ? answer : boldTerms(answer);
      setView(
        result
          ? { name: "result", job, result }
          : {
              name: "error",
              job,
              message: clientCommandMessage("emptyResult"),
            },
      );
    } catch (error) {
      if (id !== request.current) return;
      setView({
        name: "error",
        job,
        message: clientCommandMessage(serverFailure(error)),
      });
    }
  };

  // Le collage se vérifie jusqu'à 4 s : un second clic collerait deux fois.
  const replace = async (current: Extract<View, { name: "result" }>) => {
    setReplacing(true);
    const id = request.current;
    const outcome = await commands
      .selectionBubbleReplace(current.result, text, selection.target)
      .finally(() => setReplacing(false));
    if (outcome.status !== "error" || id !== request.current) return;
    const message = commandMessage(outcome.error);
    setView({
      ...current,
      replaceError:
        outcome.error.kind === "Input"
          ? { ...message, bodyKey: "bubble.replaceFailed" }
          : message,
    });
  };

  const act = (action: NovaActionId, from: "pill" | "more") => {
    if (action === "translate") {
      setView({ name: "languages", all: false, from });
      return;
    }
    countHabit(action);
    const { icon, labelKey, rewrites, instruction } = NOVA_ACTION_DEFS[action];
    void runNova({
      icon,
      title: t(labelKey),
      instruction: instruction(ui, text),
      prompt: t(`bubble.ask.${action}`),
      rewrites,
    });
  };

  const translateTo = (code: string) => {
    countHabit("translate");
    void runNova({
      icon: NOVA_ACTION_DEFS.translate.icon,
      title: `${t("bubble.translateTo")} ${languageName(code).toLocaleLowerCase(ui)}`,
      instruction: translateInstruction(code, text),
      prompt: t("bubble.ask.translate"),
      rewrites: true,
    });
  };

  const ask = (instruction: string) => {
    if (!instruction.trim()) return;
    void runNova({
      icon: Sparkles,
      title: instruction.trim(),
      instruction: instruction.trim(),
      prompt: instruction.trim(),
      rewrites: true,
    });
  };

  const languageName = (code: string) => {
    const name =
      new Intl.DisplayNames([ui], { type: "language" }).of(code) ?? code;
    return name.charAt(0).toLocaleUpperCase(ui) + name.slice(1);
  };

  const openApp = async (
    connection: Connection,
    prompt = t("bubble.ask.explain"),
    content = text,
  ) => {
    countHabit(`open:${connection.id}`);
    const launch = launchFor(
      connection,
      content,
      prompt,
      translationTarget(ui, content),
      preferences.connected.includes(connection.id),
    );
    if (launch.clipboard) {
      // Vers les notes, les titres et les listes gardent leur forme.
      if (connection.group === "notes") {
        await commands.copyFormattedText(launch.clipboard);
      } else {
        await writeText(launch.clipboard);
      }
      setView({ name: "pasted", app: connection.name });
    } else {
      void commands.selectionBubbleHide();
    }
    await openUrl(launch.url);
  };

  const run = (id: string) => {
    if (id.startsWith("open:")) {
      const connection = connectionById(id.slice(5));
      if (connection) void openApp(connection);
    } else {
      act(id as NovaActionId, "pill");
    }
  };

  const toggleSpeech = (content: string) => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    const started = speak(content, {
      uiLanguage: ui,
      rate: loadReadingComfort().speechRate,
      onEnd: () => setSpeaking(false),
    });
    setSpeaking(started);
  };

  // « Ne plus afficher dans cette application » : la liste vit dans les
  // réglages, où l'élève peut la défaire (page Connexions).
  const blockApp = async () => {
    const settings = await commands.getAppSettings();
    const current =
      settings.status === "ok"
        ? (settings.data.selection_bubble_blocklist ?? [])
        : [];
    await commands.changeSelectionBubbleBlocklistSetting([
      ...current,
      selection.target.process,
    ]);
    void commands.selectionBubbleHide();
  };

  return (
    // La marge laisse la place à l'ombre ; elle fait partie de la fenêtre mesurée.
    <div ref={box} className="w-max p-2 text-text">
      {view.name === "pill" && (
        <Shell key="pill" pill>
          {suggest(
            text,
            traits(text, selection.editable),
            preferences.habits,
            preferences.apps.agenda,
            preferences.hidden,
          ).map((id) => (
            <React.Fragment key={id}>{actionButton(id)}</React.Fragment>
          ))}
          <IconButton {...speechButton(text)} />
          <IconButton
            icon={Ellipsis}
            label={t("bubble.more")}
            onClick={() => setView({ name: "more" })}
          />
        </Shell>
      )}

      {view.name === "more" && (
        <Shell key="more" width={392} grows>
          <button
            type="button"
            onClick={() => setView({ name: "ask" })}
            className={`${FIELD} w-full cursor-text text-start text-text-secondary`}
          >
            <Sparkles size={18} className="shrink-0 text-accent" />
            <span className="min-w-0 flex-1 truncate">
              {t("bubble.askNova")}
            </span>
            <Mic size={18} className="shrink-0" />
          </button>
          <MenuLabel>{t("bubble.withNova")}</MenuLabel>
          <div className="grid grid-cols-[repeat(4,minmax(min-content,1fr))] gap-[3px]">
            {NOVA_ACTIONS.map((action) => {
              const { icon: Icon, labelKey } = NOVA_ACTION_DEFS[action];
              return (
                <button
                  key={action}
                  type="button"
                  onClick={() => act(action, "more")}
                  className={TILE}
                >
                  <Icon size={20} />
                  {t(labelKey)}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => toggleSpeech(text)}
              className={TILE}
            >
              {speaking ? <Square size={20} /> : <Volume2 size={20} />}
              {speaking ? t("bubble.stop") : t("bubble.read")}
            </button>
          </div>
          <MenuLabel>{t("bubble.sendTo")}</MenuLabel>
          <div className="grid grid-cols-5 gap-[3px] *:min-w-0">
            {CHOSEN_GROUPS.map((group) =>
              connectionById(preferences.apps[group]),
            )
              .filter(usable)
              .map((connection) => (
                <button
                  key={connection.id}
                  type="button"
                  onClick={() => void openApp(connection)}
                  className={TILE}
                >
                  <AppLogo connection={connection} size={30} />
                  {connection.name}
                </button>
              ))}
            <button
              type="button"
              onClick={() => setView({ name: "apps" })}
              className={TILE}
            >
              <span className="flex h-[30px] w-[30px] items-center justify-center rounded-[8px] bg-hover">
                <Plus size={18} />
              </span>
              {t("bubble.moreApps")}
            </button>
          </div>
        </Shell>
      )}

      {view.name === "apps" && (
        <Shell key="apps" width={768}>
          {backHeader(t("bubble.allApps"), "more")}
          <div className="bubble-scroll max-h-[calc(var(--bubble-max-h)*1.4)] overflow-y-auto">
            {GROUP_ROWS.map((groups) => {
              const apps = CONNECTIONS.filter(
                (c) => groups.includes(c.group) && usable(c),
              ).sort(
                (a, b) =>
                  groups.indexOf(a.group) - groups.indexOf(b.group) ||
                  Number(b.id === preferences.apps.ai) -
                    Number(a.id === preferences.apps.ai),
              );
              if (apps.length === 0) return null;
              return (
                <section key={groups[0]}>
                  <MenuLabel>{t(`bubble.group.${groups[0]}`)}</MenuLabel>
                  <div className="flex flex-wrap gap-1.5 px-2.5 py-px">
                    {apps.map((connection) => (
                      <button
                        key={connection.id}
                        type="button"
                        onClick={() => void openApp(connection)}
                        className="nova-press flex h-[33px] cursor-pointer items-center gap-[7px] whitespace-nowrap rounded-[11px] border border-hairline bg-inset pe-[11px] ps-1.5 text-[13.5px] font-[530] hover:bg-hover"
                      >
                        <AppLogo connection={connection} size={21} />
                        {connection.name}
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}
            <MenuSeparator />
            <MenuItem
              icon={BookOpenText}
              title={t("bubble.readInEdge")}
              onClick={() => {
                void commands.readInEdge(text, t("bubble.readInEdgeHint"));
                void commands.selectionBubbleHide();
              }}
            />
            {selection.target.process && (
              <MenuItem
                icon={Ban}
                title={t("bubble.blockApp")}
                onClick={() => void blockApp()}
              />
            )}
          </div>
        </Shell>
      )}

      {view.name === "ask" && (
        <Shell key="ask" width={392}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              ask(question);
            }}
            className={`${FIELD} pe-1 outline-2 outline-accent`}
          >
            <Sparkles size={18} className="shrink-0 text-accent" />
            <input
              autoFocus
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              aria-label={t("bubble.askNova")}
              placeholder={t("bubble.askNova")}
              maxLength={500}
              className="bubble-input min-w-0 flex-1 bg-transparent text-text placeholder:text-text-secondary"
            />
            {question.trim() ? (
              <IconButton
                type="submit"
                icon={CornerDownLeft}
                label={t("bubble.send")}
                active
              />
            ) : (
              <IconButton
                icon={Mic}
                className="-ms-2"
                label={t("bubble.dictate")}
                onClick={() => void commands.triggerTranscription("transcribe")}
              />
            )}
          </form>
          <MenuLabel>{t("bubble.ideas")}</MenuLabel>
          {IDEAS.map(({ id, icon }) => (
            <MenuItem
              key={id}
              icon={icon}
              title={t(`bubble.idea.${id}`)}
              onClick={() => ask(t(`bubble.idea.${id}`))}
            />
          ))}
        </Shell>
      )}

      {view.name === "languages" && (
        <Shell key="languages" width={300}>
          {backHeader(t("bubble.translateTo"), view.from)}
          <div className="bubble-scroll flex max-h-[var(--bubble-max-h)] flex-col gap-0.5 overflow-y-auto *:shrink-0">
            {(view.all
              ? [...TRANSLATION_LANGUAGES].sort((a, b) =>
                  languageName(a).localeCompare(languageName(b), ui),
                )
              : [
                  ...new Set([translationTarget(ui, text), ...FIRST_LANGUAGES]),
                ].slice(0, 5)
            ).map((code) => (
              <MenuItem
                key={code}
                title={languageName(code)}
                selected={code === translationTarget(ui, text)}
                onClick={() => translateTo(code)}
              />
            ))}
          </div>
          {!view.all && (
            <>
              <MenuSeparator />
              <MenuItem
                icon={Search}
                title={t("bubble.otherLanguage")}
                onClick={() => setView({ ...view, all: true })}
              />
            </>
          )}
        </Shell>
      )}

      {view.name === "running" && (
        <Shell key="running" width={430}>
          {jobHeader(view.job)}
          <div
            role="status"
            className="flex items-center gap-2.5 px-2 pb-2 pt-1 text-[15px] text-text-secondary"
          >
            <Loader2 size={18} className="animate-spin text-accent" />
            {t("bubble.running")}
          </div>
        </Shell>
      )}

      {view.name === "result" && (
        <Shell key={large ? "large" : "result"} width={large ? 680 : 430}>
          {jobHeader(view.job)}
          <div
            className={`bubble-scroll overflow-y-auto px-2 pb-1 ${large ? "max-h-[var(--bubble-large-h)]" : "max-h-[min(320px,var(--bubble-max-h))]"}`}
          >
            {AnswerText ? (
              <AnswerText
                text={view.result}
                className={`bubble-sharpen ${large ? "text-[19px]" : "text-[16.5px]"}`}
              />
            ) : (
              <p className="whitespace-pre-wrap">{view.result}</p>
            )}
            <p
              className={`mt-3 ${unchanged ? "text-[15px] font-[610]" : "text-[13px] text-text-secondary"}`}
            >
              {t(unchanged ? "bubble.unchanged" : "novaCommands.generatedNote")}
            </p>
          </div>
          {view.replaceError && (
            <p role="alert" className="px-2 pt-2 text-sm leading-relaxed">
              {t(view.replaceError.bodyKey)}
            </p>
          )}
          <footer className="mt-2.5 flex flex-wrap items-center gap-1.5 pb-1 ps-2">
            {selection.editable && view.job.rewrites && !unchanged && (
              <button
                type="button"
                disabled={replacing}
                onClick={() => void replace(view)}
                className={`${BUTTON} bg-accent text-on-accent hover:bg-accent-hover disabled:opacity-60`}
              >
                {replacing ? (
                  <Loader2 size={17} className="animate-spin" />
                ) : (
                  <Replace size={17} />
                )}
                {t("bubble.replace")}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void commands
                  .copyFormattedText(view.result)
                  .then(({ status }) => setCopied(status === "ok"));
              }}
              className={`${BUTTON} border border-hairline bg-inset hover:bg-hover`}
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? t("bubble.copied") : t("bubble.copy")}
            </button>
            <span className="ms-auto flex gap-1.5">
              <IconButton {...speechButton(spokenText(view.result))} />
              {logoButton(
                preferredNotes,
                t("bubble.saveTo", { app: preferredNotes.name }),
                () => void openApp(preferredNotes, "", view.result),
              )}
              {logoButton(
                preferredAi,
                t("bubble.continueIn", { app: preferredAi.name }),
                () => void openApp(preferredAi, view.job.prompt),
              )}
            </span>
          </footer>
        </Shell>
      )}

      {view.name === "error" && (
        <Shell key="error" width={430}>
          {jobHeader(view.job)}
          <div className="px-2 pb-1.5">
            <p className="text-[15px] font-[610]">{t(view.message.titleKey)}</p>
            <p className="mt-1 text-sm leading-relaxed text-text-secondary">
              {t(view.message.bodyKey)}
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {view.message === clientCommandMessage("failed") && (
                <button
                  type="button"
                  onClick={() => void runNova(view.job)}
                  className={`${BUTTON} bg-accent text-on-accent hover:bg-accent-hover`}
                >
                  {t("organizationOnboarding.retry")}
                </button>
              )}
              <button
                type="button"
                onClick={() => void openApp(preferredAi, view.job.prompt)}
                className={`${BUTTON} border border-hairline bg-inset hover:bg-hover`}
              >
                <AppLogo connection={preferredAi} size={18} />
                {t("bubble.askIn", { app: preferredAi.name })}
              </button>
            </div>
          </div>
        </Shell>
      )}

      {view.name === "pasted" && (
        <Shell key="pasted" pill>
          <span
            role="status"
            className="flex items-center gap-2 px-3 text-[15px] font-[560]"
          >
            <Check size={18} className="nova-pop-in text-accent" />
            {t("bubble.pasted", { app: view.app })}
          </span>
        </Shell>
      )}
    </div>
  );

  function speechButton(content: string) {
    return {
      icon: speaking ? Square : Volume2,
      label: speaking ? t("bubble.stop") : t("bubble.read"),
      onClick: () => toggleSpeech(content),
    };
  }

  function actionButton(id: string) {
    const connection = id.startsWith("open:")
      ? connectionById(id.slice(5))
      : undefined;
    const action = connection
      ? undefined
      : NOVA_ACTION_DEFS[id as NovaActionId];
    if (!connection && !action) return null;
    const Icon = action?.icon;
    return (
      <button
        type="button"
        onClick={() => run(id)}
        className="nova-press flex h-[38px] cursor-pointer items-center gap-2 whitespace-nowrap rounded-full px-3 text-base font-[560] hover:bg-hover"
      >
        {connection ? (
          <AppLogo connection={connection} size={20} />
        ) : (
          Icon && <Icon size={19} className="text-accent" />
        )}
        {connection ? connection.name : t(action!.labelKey)}
      </button>
    );
  }

  function logoButton(
    connection: Connection,
    label: string,
    onClick: () => void,
  ) {
    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={onClick}
        className="nova-press flex h-[34px] w-[34px] shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-hover"
      >
        <AppLogo connection={connection} size={24} />
      </button>
    );
  }

  function backHeader(title: string, to: "pill" | "more") {
    return (
      <header className="flex items-center gap-1 text-[15px] font-[610]">
        <IconButton
          icon={ArrowLeft}
          className="rtl:-scale-x-100"
          label={t("bubble.back")}
          onClick={() =>
            setView(to === "pill" ? { name: "pill" } : { name: "more" })
          }
        />
        <h2>{title}</h2>
      </header>
    );
  }

  function jobHeader({ icon: Icon, title }: Job) {
    return (
      <header className="flex items-center gap-2.5 pb-1.5 ps-2">
        <Icon size={19} className="shrink-0 text-accent" />
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-[640]">
          {title}
        </h2>
        {view.name === "result" && (
          <IconButton
            icon={large ? Minimize : Maximize}
            className="-me-1"
            label={t(large ? "bubble.shrink" : "bubble.enlarge")}
            onClick={() => setLarge(!large)}
          />
        )}
        <IconButton
          icon={X}
          label={t("bubble.close")}
          onClick={() => void commands.selectionBubbleHide()}
        />
      </header>
    );
  }
};

/**
 * La bulle suit l'écran où elle s'ouvre (demande de Sash, 24/10) : un peu plus
 * grande sur un grand écran, jamais plus large ni plus haute qu'un petit.
 */
function fitToScreen(): void {
  const root = document.documentElement;
  const zoom =
    Math.min(1.25, Math.max(1, screen.availWidth / 1600)) *
    textZoom(loadReadingComfort());
  root.style.zoom = String(zoom);
  root.style.setProperty(
    "--bubble-max-w",
    `${screen.availWidth / zoom - 48}px`,
  );
  root.style.setProperty(
    "--bubble-max-h",
    `${(screen.availHeight / zoom) * 0.45}px`,
  );
  // Agrandie, la réponse prend tout l'écran moins l'en-tête et les boutons.
  root.style.setProperty(
    "--bubble-large-h",
    `${Math.max(160, screen.availHeight / zoom - 230)}px`,
  );
}

const TILE =
  "bubble-tile nova-press flex cursor-pointer flex-col items-center gap-1.5 rounded-[13px] px-0.5 py-[9px] text-center text-[13px] font-[530] leading-tight hover:bg-hover";
const FIELD =
  "flex min-h-10 items-center gap-2.5 rounded-control border border-hairline bg-inset px-3 text-[14.5px]";
const BUTTON =
  "nova-press flex h-[38px] cursor-pointer items-center gap-2 whitespace-nowrap rounded-full px-4 text-[14.5px] font-[610]";

/** La taille de la forme précédente : la suivante grandit à partir d'elle. */
let lastSize: { width: number; height: number } | null = null;

/**
 * La forme de la bulle, pastille ou carte. Une vue plus grande que la
 * précédente s'étire depuis elle : seul le fond bouge, le texte reste net.
 */
const Shell: React.FC<{
  children: React.ReactNode;
  pill?: boolean;
  width?: number;
  /** S'élargit plutôt que de couper un mot long (allemand, texte espacé). */
  grows?: boolean;
}> = ({ children, pill, width, grows }) => {
  const back = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = back.current;
    if (!element) return;
    const { offsetWidth, offsetHeight } = element;
    const from = pill ? null : lastSize;
    lastSize = { width: offsetWidth, height: offsetHeight };
    if (!from || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Jamais plus grand que la fenêtre : elle couperait le mouvement.
    const x = Math.min(1, from.width / offsetWidth);
    const y = Math.min(1, from.height / offsetHeight);
    element.animate(
      [{ transform: `scale(${x}, ${y})` }, { transform: "none" }],
      { duration: 360, easing: "cubic-bezier(0.2, 0.9, 0.25, 1)" },
    );
  }, [pill]);
  return (
    <div
      style={{ width }}
      className={`relative max-w-[var(--bubble-max-w)] ${pill ? "bubble-in" : ""} ${grows ? "min-w-min" : ""}`}
    >
      <div
        ref={back}
        aria-hidden="true"
        className={`shadow-bubble absolute inset-0 origin-top-left bg-pop-solid ${
          pill ? "rounded-full" : "rounded-[22px]"
        }`}
      />
      <div
        className={`bubble-content relative ${
          pill ? "flex h-[52px] items-center px-[9px]" : "p-[9px]"
        }`}
      >
        {children}
      </div>
    </div>
  );
};

export default SelectionBubble;
