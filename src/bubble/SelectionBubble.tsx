import React, {
  Suspense,
  lazy,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  Ellipsis,
  Replace,
  Square,
  Volume2,
  X,
  BookOpenText,
} from "@/components/icons/iconsax";

import { commands, type TargetWindow } from "@/bindings";
import { AppLogo } from "@/components/shared/AppLogo";
import { NOVA_ACTION_DEFS, translationTarget } from "@/lib/bubble/actions";
import {
  CONNECTIONS,
  GROUP_ORDER,
  connectionById,
  fits,
  launchFor,
  type Connection,
} from "@/lib/bubble/connections";
import { countHabit, loadBubblePreferences } from "@/lib/bubble/preferences";
import {
  NOVA_ACTIONS,
  suggest,
  traits,
  type NovaActionId,
} from "@/lib/bubble/suggest";
import {
  clientCommandMessage,
  commandMessage,
  serverFailure,
  type CommandMessage,
} from "@/lib/commands/errors";
import { OrganizationApi } from "@/lib/organizationApi";
import { loadReadingComfort } from "@/lib/readingComfort";
import { speak, stopSpeaking } from "@/lib/speech";

// La pastille n'affiche aucune réponse : le moteur Markdown n'arrive qu'à la
// première action, pendant que le serveur travaille.
const loadMarkdown = () => import("react-markdown");
const ReactMarkdown = lazy(loadMarkdown);

interface Selection {
  text: string;
  editable: boolean;
  target: TargetWindow;
}

type View =
  | { name: "pill" }
  | { name: "more" }
  | { name: "running"; action: NovaActionId }
  | {
      name: "result";
      action: NovaActionId;
      result: string;
      /** « Remplacer » refusé : le résultat reste affiché, donc copiable. */
      replaceError?: CommandMessage;
    }
  | { name: "error"; action: NovaActionId; message: CommandMessage }
  | { name: "pasted"; app: string };

/** Les vues qui restent à l'écran quand l'élève clique ailleurs. */
const PINNED: View["name"][] = ["running", "result", "error"];

/**
 * La bulle de sélection.
 *
 * Une pastille de trois actions choisies pour le texte (`suggest`), plus Lire
 * et « Plus ». Un clic sur une action de Nova affiche la réponse dans la bulle,
 * un clic sur une application l'ouvre avec le texte. La fenêtre prend la
 * taille de son contenu (`selectionBubbleLayout`) et ne prend jamais le focus.
 */
export const SelectionBubble: React.FC = () => {
  const { t, i18n } = useTranslation();
  const [selection, setSelection] = useState<Selection | null>(null);
  const [view, setView] = useState<View>({ name: "pill" });
  const [speaking, setSpeaking] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Une réponse arrivée après une nouvelle sélection ne doit pas s'afficher.
  const request = useRef(0);

  useEffect(() => {
    const show = listen<Selection>("selection-bubble-show", (event) => {
      request.current += 1;
      stopSpeaking();
      setSpeaking(false);
      setCopied(false);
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
      void commands.selectionBubbleLayout(
        Math.ceil(rect.width),
        Math.ceil(rect.height),
        pinned,
      );
    };
    layout();
    const observer = new ResizeObserver(layout);
    observer.observe(element);
    return () => observer.disconnect();
  }, [selection, view]);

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
  const ui = i18n.language;

  const runNova = async (action: NovaActionId) => {
    countHabit(action);
    void loadMarkdown();
    const id = ++request.current;
    setView({ name: "running", action });
    try {
      // Le serveur et le jeton de l'école sont joints côté Rust.
      const response = await new OrganizationApi("").executeCommand(
        NOVA_ACTION_DEFS[action].instruction(ui, text),
        text,
      );
      if (id !== request.current) return;
      const result = response.text?.trim() ?? "";
      setView(
        result
          ? { name: "result", action, result }
          : {
              name: "error",
              action,
              message: clientCommandMessage("emptyResult"),
            },
      );
    } catch (error) {
      if (id !== request.current) return;
      setView({
        name: "error",
        action,
        message: clientCommandMessage(serverFailure(error)),
      });
    }
  };

  const openApp = async (
    connection: Connection,
    action: NovaActionId = "explain",
    content = text,
  ) => {
    countHabit(`open:${connection.id}`);
    const launch = launchFor(
      connection,
      content,
      t(`bubble.ask.${action}`),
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
      void runNova(id as NovaActionId);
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

  const preferences = loadBubblePreferences();
  const preferredAi =
    connectionById(preferences.apps.ai) ?? connectionById("copilot")!;
  const preferredNotes =
    connectionById(preferences.apps.notes) ?? connectionById("onenote")!;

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
    <div ref={box} className="w-max p-2">
      <div>
        {view.name === "pill" && (
          <Pill>
            {suggest(
              text,
              traits(text, selection.editable),
              preferences.habits,
              preferences.apps.agenda,
            ).map((id) => (
              <React.Fragment key={id}>{actionButton(id)}</React.Fragment>
            ))}
            <Divider />
            <IconButton
              label={speaking ? t("bubble.stop") : t("bubble.read")}
              onClick={() => toggleSpeech(text)}
            >
              {speaking ? <Square size={15} /> : <Volume2 size={16} />}
            </IconButton>
            <IconButton
              label={t("bubble.more")}
              onClick={() => setView({ name: "more" })}
            >
              <Ellipsis size={17} />
            </IconButton>
          </Pill>
        )}

        {view.name === "more" && (
          <Card>
            <header className="flex items-center gap-2 border-b border-hairline px-2 py-1.5">
              <IconButton
                label={t("bubble.back")}
                onClick={() => setView({ name: "pill" })}
              >
                <ArrowLeft size={16} />
              </IconButton>
              <p className="min-w-0 flex-1 truncate text-xs text-text-secondary">
                {text}
              </p>
            </header>
            <div className="max-h-[min(360px,var(--bubble-max-h))] overflow-y-auto px-3 pb-3">
              <GroupTitle>{t("bubble.withNova")}</GroupTitle>
              <div className="grid grid-cols-4 gap-1">
                {NOVA_ACTIONS.map((action) => {
                  const { icon: Icon, labelKey } = NOVA_ACTION_DEFS[action];
                  return (
                    <button
                      key={action}
                      type="button"
                      onClick={() => void runNova(action)}
                      className={TILE}
                    >
                      <Icon size={18} className="text-accent" />
                      <span className="text-center">{t(labelKey)}</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => toggleSpeech(text)}
                  className={TILE}
                >
                  {speaking ? (
                    <Square size={18} className="text-accent" />
                  ) : (
                    <Volume2 size={18} className="text-accent" />
                  )}
                  <span>{speaking ? t("bubble.stop") : t("bubble.read")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void commands.readInEdge(text, t("bubble.readInEdgeHint"));
                    void commands.selectionBubbleHide();
                  }}
                  className={TILE}
                >
                  <BookOpenText size={18} className="text-accent" />
                  <span>{t("bubble.readInEdge")}</span>
                </button>
              </div>
              {GROUP_ORDER.map((group) => {
                const apps = CONNECTIONS.filter(
                  (c) => c.group === group && fits(c, text),
                ).sort(
                  (a, b) =>
                    Number(b.id === preferredAi.id) -
                    Number(a.id === preferredAi.id),
                );
                if (apps.length === 0) return null;
                return (
                  <section key={group}>
                    <GroupTitle>{t(`bubble.group.${group}`)}</GroupTitle>
                    <div className="flex flex-wrap gap-1.5">
                      {apps.map((connection) => (
                        <button
                          key={connection.id}
                          type="button"
                          onClick={() => void openApp(connection)}
                          className="flex items-center gap-1.5 rounded-chip border border-hairline py-1 pe-2.5 ps-1.5 text-[12px] text-text transition-colors duration-[120ms] hover:border-accent/40 hover:bg-accent/5 active:bg-accent/15 cursor-pointer"
                        >
                          <AppLogo connection={connection} size={16} />
                          {connection.name}
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })}
              {selection.target.process && (
                <button
                  type="button"
                  onClick={() => void blockApp()}
                  className="mt-4 w-full rounded-chip px-2 py-1.5 text-start text-xs text-text-secondary transition-colors duration-[120ms] hover:bg-mid-gray/10 hover:text-text cursor-pointer"
                >
                  {t("bubble.blockApp")}
                </button>
              )}
            </div>
          </Card>
        )}

        {view.name === "running" && (
          <Card>
            {cardHeader(view.action)}
            <div
              className="space-y-2 px-4 py-4"
              role="status"
              aria-label={t("bubble.running")}
            >
              <p className="text-xs text-text-secondary">
                {t("bubble.running")}
              </p>
              {[92, 78, 60].map((width) => (
                <div
                  key={width}
                  style={{ width: `${width}%` }}
                  className="h-2.5 rounded-full bg-mid-gray/15 motion-safe:animate-pulse"
                />
              ))}
            </div>
          </Card>
        )}

        {view.name === "result" && (
          <Card wide>
            {cardHeader(view.action)}
            <div className="max-h-[min(300px,var(--bubble-max-h))] overflow-y-auto px-4 py-3">
              {/* Les modèles répondent en markdown : afficher le gras et les listes, pas les ** (tournage 10/11). */}
              <div className="text-[15px] leading-relaxed text-text [&_li]:mt-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_p+*]:mt-2 [&_strong]:font-semibold [&_ul]:list-disc [&_ul]:pl-5">
                <Suspense
                  fallback={
                    <p className="whitespace-pre-wrap">{view.result}</p>
                  }
                >
                  <ReactMarkdown
                    allowedElements={[
                      "p",
                      "strong",
                      "em",
                      "ul",
                      "ol",
                      "li",
                      "br",
                      "code",
                    ]}
                    unwrapDisallowed
                  >
                    {view.result}
                  </ReactMarkdown>
                </Suspense>
              </div>
              <p className="mt-3 text-xs text-text-secondary">
                {t("novaCommands.generatedNote")}
              </p>
            </div>
            {view.replaceError && (
              <p
                role="alert"
                className="border-t border-hairline px-4 py-2 text-sm leading-relaxed text-text"
              >
                {t(view.replaceError.bodyKey)}
              </p>
            )}
            <footer className="flex flex-wrap items-center gap-1 border-t border-hairline px-2 py-1.5">
              <FooterButton onClick={() => toggleSpeech(view.result)}>
                {speaking ? <Square size={14} /> : <Volume2 size={15} />}
                {speaking ? t("bubble.stop") : t("bubble.read")}
              </FooterButton>
              <FooterButton
                onClick={() => {
                  void commands
                    .copyFormattedText(view.result)
                    .then(({ status }) => setCopied(status === "ok"));
                }}
              >
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? t("bubble.copied") : t("bubble.copy")}
              </FooterButton>
              {selection.editable && NOVA_ACTION_DEFS[view.action].rewrites && (
                <FooterButton
                  onClick={() => {
                    void commands
                      .selectionBubbleReplace(
                        view.result,
                        selection.text,
                        selection.target,
                      )
                      .then((outcome) => {
                        if (outcome.status === "error") {
                          setView({
                            ...view,
                            replaceError: commandMessage(outcome.error),
                          });
                        }
                      });
                  }}
                >
                  <Replace size={15} />
                  {t("bubble.replace")}
                </FooterButton>
              )}
              <span className="flex-1" />
              <FooterButton
                label={t("bubble.saveTo", { app: preferredNotes.name })}
                onClick={() =>
                  void openApp(preferredNotes, view.action, view.result)
                }
              >
                <AppLogo connection={preferredNotes} size={15} />
                {/* Avec « Remplacer », la place manque : les logos, et leur nom au survol. */}
                {!selection.editable && preferredNotes.name}
              </FooterButton>
              <FooterButton
                label={t("bubble.continueIn", { app: preferredAi.name })}
                onClick={() => void openApp(preferredAi, view.action)}
              >
                <AppLogo connection={preferredAi} size={15} />
                {!selection.editable && preferredAi.name}
                <ArrowUpRight size={13} className="text-text-secondary" />
              </FooterButton>
            </footer>
          </Card>
        )}

        {view.name === "error" && (
          <Card>
            {cardHeader(view.action)}
            <div className="px-4 py-3">
              <p className="text-sm font-medium text-text">
                {t(view.message.titleKey)}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-text-secondary">
                {t(view.message.bodyKey)}
              </p>
              <button
                type="button"
                onClick={() => void openApp(preferredAi, view.action)}
                className="mt-3 flex items-center gap-2 rounded-control bg-accent px-3 py-1.5 text-sm font-medium text-on-accent transition-colors duration-[120ms] hover:bg-accent-hover cursor-pointer"
              >
                <AppLogo connection={preferredAi} size={16} />
                {t("bubble.askIn", { app: preferredAi.name })}
                <ArrowUpRight size={14} />
              </button>
            </div>
          </Card>
        )}

        {view.name === "pasted" && (
          <Pill>
            <span className="flex items-center gap-2 px-2 py-1 text-[13px] text-text">
              <Check size={15} className="text-accent" />
              {t("bubble.pasted", { app: view.app })}
            </span>
          </Pill>
        )}
      </div>
    </div>
  );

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
        className="flex items-center h-8 gap-1.5 rounded-chip px-2.5 text-[13px] font-medium text-text transition-colors duration-[120ms] hover:bg-accent/10 active:bg-accent/20 cursor-pointer"
      >
        {connection ? (
          <AppLogo connection={connection} size={16} />
        ) : (
          Icon && <Icon size={17} className="text-accent" />
        )}
        {connection ? connection.name : t(action!.labelKey)}
      </button>
    );
  }

  function cardHeader(action: NovaActionId) {
    const { icon: Icon, labelKey } = NOVA_ACTION_DEFS[action];
    return (
      <header className="flex items-center gap-2 border-b border-hairline py-1.5 pe-1.5 ps-3.5">
        <Icon size={17} className="text-accent" />
        <h2 className="flex-1 text-sm font-medium text-text">{t(labelKey)}</h2>
        <IconButton
          label={t("bubble.close")}
          onClick={() => void commands.selectionBubbleHide()}
        >
          <X size={16} />
        </IconButton>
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
  const zoom = Math.min(1.25, Math.max(1, screen.availWidth / 1600));
  root.style.zoom = String(zoom);
  root.style.setProperty(
    "--bubble-max-w",
    `${screen.availWidth / zoom - 48}px`,
  );
  root.style.setProperty(
    "--bubble-max-h",
    `${(screen.availHeight / zoom) * 0.45}px`,
  );
}

/** Une action de la grille « Plus ». */
const TILE =
  "flex flex-col items-center gap-1 rounded-chip px-1 py-2 text-[12px] leading-tight text-text transition-colors duration-[120ms] hover:bg-accent/10 active:bg-accent/20 cursor-pointer";

// Pastille et carte ont la même forme, celle des menus de Windows 11 : l'une
// s'agrandit en l'autre. Rayon extérieur 12 = rayon des boutons 8 + marge 4.
const Pill: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="bubble-in flex items-center gap-0.5 rounded-card border border-hairline-strong bg-surface p-1 shadow-bubble">
    {children}
  </div>
);

const Card: React.FC<{ children: React.ReactNode; wide?: boolean }> = ({
  children,
  wide,
}) => (
  <div
    className={`bubble-in flex max-w-[var(--bubble-max-w)] flex-col overflow-hidden rounded-card border border-hairline-strong bg-surface shadow-bubble ${
      wide ? "w-[400px]" : "w-[360px]"
    }`}
  >
    {children}
  </div>
);

const Divider: React.FC = () => (
  <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-hairline" />
);

const GroupTitle: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h3 className="mb-1.5 mt-3 text-[11px] font-semibold uppercase tracking-wide text-text-secondary">
    {children}
  </h3>
);

const IconButton: React.FC<{
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ label, onClick, children }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    onClick={onClick}
    className="flex h-8 w-8 items-center justify-center rounded-chip text-text-secondary transition-colors duration-[120ms] hover:bg-mid-gray/10 active:bg-mid-gray/20 hover:text-text cursor-pointer"
  >
    {children}
  </button>
);

const FooterButton: React.FC<{
  onClick: () => void;
  children: React.ReactNode;
  /** Le nom complet, quand le bouton n'en montre qu'une partie. */
  label?: string;
}> = ({ onClick, children, label }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={label}
    className="flex items-center gap-1.5 whitespace-nowrap rounded-chip px-2 py-1.5 text-[13px] text-text transition-colors duration-[120ms] hover:bg-mid-gray/10 active:bg-mid-gray/20 cursor-pointer"
  >
    {children}
  </button>
);

export default SelectionBubble;
