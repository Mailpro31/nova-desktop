import type { Page } from "@playwright/test";

interface MockOptions {
  /** Bulle de dictée « toujours affichée ». */
  persistentOverlay?: boolean;
  session?: { server_url: string; email: string } | null;
  config?: Record<string, unknown> | null;
  /**
   * Ce que `/api/config` répond quand une adresse de serveur est saisie.
   *
   * Distinct de `config`, qui est la configuration **locale** posée par la DSI.
   * Une installation Organization non configurée n'a que la seconde : c'est
   * précisément le cas que le parcours doit savoir traiter.
   */
  serverConfig?: Record<string, unknown> | null;
  /** Ce que `get_available_models` renvoie : le catalogue et l'état disque. */
  models?: Array<Record<string, unknown>>;
  /**
   * Réponse de `/api/config` adresse par adresse, prioritaire sur `serverConfig`.
   *
   * `null` simule un serveur qui ne répond pas : la commande échoue, comme la
   * commande Rust quand l'hôte est injoignable. Sans cela, impossible de prouver
   * que la surface suit le serveur **actuellement saisi** et non le précédent.
   */
  serverConfigs?: Record<string, Record<string, unknown> | null>;
  onboardingCompleted?: boolean;
  reachable?: boolean;
  language?: string;
  theme?: "light" | "dark" | "system";
  prompts?: Array<{ id: string; name: string; prompt: string }>;
  firstRunCompleted?: boolean;
  authProviders?: Record<string, unknown>;
  ssoError?: unknown;
  deployment?: Record<string, unknown> | null;
  discovery?: Record<string, unknown>;
  discoveryError?: unknown;
  /** Dictées servies par `get_history_entries`. Absentes, l'historique est vide. */
  historyEntries?: Array<Record<string, unknown>>;
  /**
   * Termes que `correct_history_entry` rend pour une dictée corrigée. Le
   * calcul réel est testé côté Rust (`voice_calibration::corrected_terms`).
   */
  correctionTerms?: Array<{ expected: string; heard: string }>;
  /** Termes proposés par « Analyser un document ». */
  documentTerms?: string[];
  /**
   * Catalogue Learn servi par `fetch_learning_catalog`. Absent, la commande
   * répond `null` comme avant, et la progression aussi.
   */
  learningCatalog?: Record<string, unknown>;
  /** Progression servie par `fetch_learning_progress`. Absente, rien n'est commencé. */
  learningProgress?: Record<string, unknown>;
  /** Catégories que `/api/me` annonce fermées (`closed_capabilities`). */
  closedCapabilities?: string[];
  /** `membership` de `/api/me` (groupes, `groups_visible`). */
  membership?: Record<string, unknown>;
  /** Reponse de `discover_organization_by_email`. Absente, aucun enregistrement. */
  emailDiscovery?: {
    domain: string;
    organization_name: string;
    service_endpoint: string;
  };
}

export async function mockTauri(page: Page, options: MockOptions = {}) {
  await page.addInitScript((settings) => {
    // Comme les WebView2 récentes : `scrollTo` rend une promesse. Un effet qui
    // la renvoie à React fait tomber toute la fenêtre.
    const scrollTo = Element.prototype.scrollTo;
    Element.prototype.scrollTo = function (this: Element, ...args: unknown[]) {
      (scrollTo as (...a: unknown[]) => void).apply(this, args);
      return Promise.resolve() as never;
    } as typeof scrollTo;

    const callbacks = new Map<number, (...args: unknown[]) => void>();
    const eventCallbacks = new Map<string, number>();
    let nextCallbackId = 1;
    let currentSession = settings.session ?? null;
    const appSettings = {
      app_language: settings.language ?? "en",
      theme: settings.theme ?? "system",
      onboarding_completed: settings.onboardingCompleted ?? true,
      debug_mode: false,
      push_to_talk: false,
      audio_feedback_enabled: false,
      bindings: {
        transcribe: { current_binding: "F9" },
        cancel: { current_binding: "Escape" },
        transcribe_with_post_process: { current_binding: "Ctrl+F9" },
      },
      post_process_prompts: settings.prompts ?? [],
      post_process_selected_prompt_id: "auto",
      selected_language: "auto",
      post_process_enabled: true,
      persistent_overlay: settings.persistentOverlay ?? false,
    };
    if (currentSession && settings.firstRunCompleted !== false) {
      const organization = settings.config?.organization as
        | { id?: string }
        | undefined;
      const organizationId = organization?.id ?? "nova-campus";
      const safe = (value: string) =>
        value.toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
      localStorage.setItem(
        `nova-campus-first-run-v1:${safe(organizationId)}:${safe(currentSession.email)}`,
        JSON.stringify({
          version: 1,
          stage: "complete",
          completed: true,
          startedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
        }),
      );
    }

    const invoke = async (
      command: string,
      args: Record<string, unknown> = {},
    ) => {
      switch (command) {
        case "organization_auth_providers":
          return (
            settings.authProviders ?? {
              microsoft_entra: false,
              google_workspace: false,
              oidc: false,
            }
          );
        case "get_deployment_state":
          return (
            settings.deployment ?? {
              managed: false,
              organization_id: null,
              control_plane_origin: null,
              error: null,
            }
          );
        case "discover_organization":
          localStorage.setItem("nova.test.discovery", JSON.stringify(args));
          if (settings.discoveryError) throw settings.discoveryError;
          return (
            settings.discovery ?? {
              organization: String(args.organization),
              display_name: "Example Organization",
              service_endpoint: "https://nova.example.test",
              deployment_mode: "dedicated",
              contract_version: 1,
            }
          );
        case "sign_in_with_organization":
          localStorage.setItem("nova.test.sso", JSON.stringify(args));
          if (settings.ssoError) throw settings.ssoError;
          currentSession = {
            server_url: String(args.serverUrl),
            email: "member@example.test",
          };
          return currentSession;
        case "get_app_settings":
        case "get_default_settings":
          return appSettings;
        case "load_organization_session":
          return currentSession;
        case "clear_organization_session":
          currentSession = null;
          return null;
        case "get_organization_config":
          return settings.config ?? null;
        case "fetch_organization_server_config": {
          const fetches = Number(
            localStorage.getItem("nova.test.serverConfigFetches") ?? "0",
          );
          localStorage.setItem(
            "nova.test.serverConfigFetches",
            String(fetches + 1),
          );
          const requested = String(args.serverUrl);
          if (settings.serverConfigs && requested in settings.serverConfigs) {
            const answer = settings.serverConfigs[requested];
            if (answer === null) throw `Serveur injoignable : ${requested}`;
            return answer;
          }
          return settings.serverConfig !== undefined
            ? settings.serverConfig
            : (settings.config ?? null);
        }
        case "check_organization_server_reachability":
          return settings.reachable ?? true;
        case "request_organization_auth":
          localStorage.setItem("nova.test.emailRequested", "true");
          return { sent: true };
        case "verify_organization_auth":
          if (args.code === "000000") throw "HTTP 400: Code incorrect";
          currentSession = {
            server_url: String(args.serverUrl),
            email: String(args.email),
          };
          return currentSession;
        case "start_organization_entra_auth":
          return {
            flow_id: "microsoft-flow",
            user_code: "ABCD-EFGH",
            verification_uri: "https://microsoft.com/devicelogin",
            verification_uri_complete:
              "https://microsoft.com/devicelogin?otc=ABCD-EFGH",
            expires_in: 900,
            interval: 1,
            message: "Sign in",
          };
        case "poll_organization_entra_auth":
          currentSession = {
            server_url: String(args.serverUrl),
            email: "student@example.edu",
          };
          return {
            status: "complete",
            email: currentSession.email,
            retry_after: null,
          };
        case "set_organization_suspended":
          localStorage.setItem("nova.test.suspended", JSON.stringify(args));
          return null;
        case "discover_organization_by_email": {
          // Ce que le DNS et le serveur repondraient, sans reseau.
          const answer = settings.emailDiscovery;
          if (!answer) throw { code: "RecordNotFound" };
          return answer;
        }
        case "get_organization_me":
          // Lu à chaque appel : un test peut suspendre puis réactiver le
          // membre sans recharger la page, comme le ferait l'administrateur.
          if (localStorage.getItem("nova.test.meStatus") === "403") {
            throw 'HTTP 403: {"detail":"Compte suspendu — contactez votre administrateur"}';
          }
          return {
            email: currentSession?.email ?? "student@example.edu",
            role: "student",
            cohort: "AERO 2",
            organization:
              (settings.config?.organization as { name?: string } | undefined)
                ?.name ?? null,
            ...(settings.closedCapabilities
              ? {
                  contract_version: 2,
                  closed_capabilities: settings.closedCapabilities,
                }
              : {}),
            ...(settings.membership
              ? { contract_version: 2, membership: settings.membership }
              : {}),
          };
        case "format_organization_structured_notes":
          localStorage.setItem(
            "nova.test.structuredNotes",
            JSON.stringify(args),
          );
          return {
            text: `Structured ${String(args.noteType)}: ${String(args.text)}`,
          };
        case "format_organization_engineering_notes":
          localStorage.setItem(
            "nova.test.engineeringNotes",
            JSON.stringify(args),
          );
          return { text: `Structured: ${String(args.text)}` };
        case "correct_history_entry":
          localStorage.setItem("nova.test.correction", JSON.stringify(args));
          return settings.correctionTerms ?? [];
        case "analyze_organization_document":
          return { terms: settings.documentTerms ?? [] };
        case "add_organization_dictionary_entry": {
          const added = JSON.parse(
            localStorage.getItem("nova.test.dictionary") ?? "[]",
          ) as unknown[];
          added.push(args);
          localStorage.setItem("nova.test.dictionary", JSON.stringify(added));
          return { id: added.length };
        }
        case "learn_organization_dictionary": {
          const learned = JSON.parse(
            localStorage.getItem("nova.test.learned") ?? "[]",
          ) as unknown[];
          learned.push(args);
          localStorage.setItem("nova.test.learned", JSON.stringify(learned));
          return { learned: true };
        }
        case "get_history_entries": {
          const entries = settings.historyEntries ?? [];
          return { entries, total: entries.length };
        }
        case "fetch_learning_catalog":
          return settings.learningCatalog ?? null;
        case "fetch_organization_changes":
          // Absents, comme face à un serveur qui ne connaît pas la sonde.
          return null;
        case "fetch_learning_progress":
          return settings.learningCatalog
            ? (settings.learningProgress ?? { catalog_version: 1, lessons: [] })
            : null;
        case "get_available_microphones":
          return [
            { index: "default", name: "System microphone", is_default: true },
          ];
        case "get_available_models":
          return settings.models ?? [];
        case "prepare_local_fallback_model":
          localStorage.setItem("nova.test.localFallback", JSON.stringify(args));
          return null;
        case "get_audio_devices":
        case "get_output_devices":
        case "get_lexicon_suggestions":
          return [];
        case "get_windows_microphone_permission_status":
          return { supported: false, overall_access: "allowed" };
        case "is_transcribe_cpu_only_mode":
        case "is_portable":
          return false;
        case "plugin:app|version":
          return "1.0.36";
        case "plugin:os|hostname":
          return "campus-workstation";
        case "plugin:event|listen":
          eventCallbacks.set(String(args.event), Number(args.handler));
          return 1;
        case "plugin:event|unlisten":
        case "change_selected_language_setting":
        case "change_post_process_enabled_setting":
        case "set_post_process_selected_prompt":
          return null;
        case "trigger_transcription": {
          const callbackId = eventCallbacks.get("history-update-payload");
          if (callbackId) {
            window.setTimeout(() => {
              callbacks.get(callbackId)?.({
                event: "history-update-payload",
                id: 1,
                payload: {
                  action: "added",
                  entry: {
                    id: 1,
                    file_name: "first-dictation.wav",
                    timestamp: Date.now(),
                    saved: true,
                    title: "First dictation",
                    transcription_text:
                      "Send Lucas the project update tomorrow morning.",
                    post_processed_text: null,
                    post_process_prompt: null,
                    post_process_requested: false,
                  },
                },
              });
            }, 50);
          }
          return null;
        }
        case "initialize_enigo":
        case "initialize_shortcuts":
        case "complete_organization_onboarding":
        case "set_organization_mode":
          return null;
        default:
          return null;
      }
    };

    const browserWindow = window as typeof window & {
      __TAURI_INTERNALS__?: Record<string, unknown>;
      __TAURI_OS_PLUGIN_INTERNALS__?: Record<string, unknown>;
    };
    browserWindow.__TAURI_INTERNALS__ = {
      invoke,
      transformCallback(callback: (...args: unknown[]) => void, once = false) {
        const id = nextCallbackId++;
        callbacks.set(id, (...args: unknown[]) => {
          callback(...args);
          if (once) callbacks.delete(id);
        });
        return id;
      },
      unregisterCallback(id: number) {
        callbacks.delete(id);
      },
      runCallback(id: number, data: unknown) {
        callbacks.get(id)?.(data);
      },
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main", windowLabel: "main" },
      },
      convertFileSrc(path: string) {
        return path;
      },
    };
    // Déclenche un événement Tauri déjà écouté, comme le ferait le backend :
    // la bulle, par exemple, n'affiche sa carte au repos que sur `show-overlay`.
    (
      window as typeof window & {
        __NOVA_TEST_EMIT__?: (event: string, payload: unknown) => boolean;
      }
    ).__NOVA_TEST_EMIT__ = (event: string, payload: unknown) => {
      const handler = eventCallbacks.get(event);
      if (!handler) return false;
      callbacks.get(handler)?.({ event, id: 0, payload });
      return true;
    };
    browserWindow.__TAURI_OS_PLUGIN_INTERNALS__ = {
      platform: "linux",
      os_type: "linux",
      family: "unix",
      arch: "x86_64",
      version: "test",
      eol: "\n",
      exe_extension: "",
    };
  }, options);
}
