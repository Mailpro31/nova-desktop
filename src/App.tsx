import {
  useEffect,
  useState,
  useRef,
  type ReactNode,
  type ComponentType,
  Suspense,
} from "react";
import { toast, Toaster } from "sonner";
import { NOTICE_DURATION_MS } from "@/lib/notifications";
import {
  CircleAlert,
  CircleCheck,
  Info,
  TriangleAlert,
} from "@/components/icons/iconsax";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { platform } from "@tauri-apps/plugin-os";
import {
  checkAccessibilityPermission,
  checkMicrophonePermission,
} from "tauri-plugin-macos-permissions-api";
import { ModelStateEvent, RecordingErrorEvent } from "./lib/types/events";
import "./App.css";
import AccessibilityPermissions from "./components/AccessibilityPermissions";
import AppShell from "./components/shell/AppShell";
import NovaCommandsHost from "./components/commands/NovaCommandsHost";
import {
  AccessibilityOnboarding,
  WritingStylesIntroStep,
  AppsSetupStep,
  OrganizationOnboarding,
  CustomizeStep,
  SmartSetupStep,
  TutorialOnboarding,
  FeatureTourGate,
  VoiceCalibrationStep,
} from "./components/onboarding";
import { SidebarSection, SECTIONS_CONFIG } from "./components/Sidebar";
import { WhatsNewGate } from "./components/whats-new";
import { LexiconSuggestions } from "./components/LexiconSuggestions";
import { useSettings } from "./hooks/useSettings";
import { useOrganizationStatus } from "./hooks/useOrganizationStatus";
import { useSystemReadiness } from "./hooks/useSystemReadiness";
import { useOnboardingFlow } from "./hooks/useOnboardingFlow";
import { useOrganizationUpdates } from "./hooks/useOrganizationUpdates";
import { reconcileWithLegacySetting } from "./lib/onboarding/progress";
import { markTourSeen } from "./lib/featureTour";
import { useSettingsStore } from "./stores/settingsStore";
import { refreshOrganizationConfig } from "./stores/organizationStore";
import { currentOrganizationWordingKey } from "./hooks/useOrganizationWording";
import { commands } from "@/bindings";
import { getLanguageDirection, initializeRTL } from "@/lib/utils/rtl";
import {
  markAttentionSeen,
  showAttentionToast,
} from "@/lib/attentionNotifications";
import { useOrganizationLocalFallback } from "@/hooks/useOrganizationLocalFallback";
import { useOrganizationSuspension } from "@/hooks/useOrganizationSuspension";
import { OrganizationSuspended } from "@/components/organization/OrganizationSuspended";
import { useOrganizationSignInRequired } from "@/hooks/useOrganizationSignInRequired";
import {
  forgetLabEnrollment,
  IS_LAB_BUILD,
  labEnrollmentDone,
} from "@/lib/lab";
import { invoke } from "@tauri-apps/api/core";
import { STARTUP_STALL_MS, startupScreen } from "@/lib/startupGate";
import LabJoin from "./components/onboarding/LabJoin";
import {
  StartupLoading,
  StartupStalled,
} from "./components/startup/StartupScreen";
import { clearOrganizationSession } from "@/lib/organizationSession";

// Le parcours de première ouverture n'est plus une suite figée : il est
// calculé depuis l'état réel du système (voir `useOnboardingFlow`). App.tsx
// ne conserve donc qu'une question — s'agit-il d'une première ouverture ?

const renderSettingsContent = (
  section: SidebarSection,
  onNavigate: (section: SidebarSection) => void,
) => {
  // L'accueil renvoie vers d'autres sections ; les autres composants de
  // section n'attendent aucune prop.
  if (section === "home") {
    const Component = SECTIONS_CONFIG[section].component as ComponentType<{
      onNavigate?: (section: SidebarSection) => void;
    }>;
    return <Component onNavigate={onNavigate} />;
  }
  const ActiveComponent =
    SECTIONS_CONFIG[section]?.component || SECTIONS_CONFIG.home.component;
  return <ActiveComponent />;
};

function App() {
  const { t, i18n } = useTranslation();
  // `null` tant que l'état persisté n'a pas été lu.
  const [isFirstRun, setIsFirstRun] = useState<boolean | null>(null);
  const [customizing, setCustomizing] = useState(false);
  const [currentSection, setCurrentSection] = useState<SidebarSection>("home");

  const { settings, updateSetting } = useSettings();
  const readiness = useSystemReadiness();
  const { session: campusSessionState, refresh: refreshOrganizationStatus } =
    useOrganizationStatus();
  // Le repli local d'une organisation a besoin d'un modèle sur le disque. Il
  // se prépare dès qu'un membre est connecté, dans sa langue de dictée.
  useOrganizationLocalFallback({
    signedIn: campusSessionState !== null,
    language:
      settings === null
        ? null
        : settings.selected_language && settings.selected_language !== "auto"
          ? settings.selected_language
          : i18n.language,
  });

  // Le paquet Lab n'a qu'une porte d'entrée, et elle ne dépend d'aucune sonde.
  // L'état est lu de façon synchrone : l'écran doit exister à la première
  // frame, pas après un aller-retour asynchrone.
  const [labEnrolled, setLabEnrolled] = useState(labEnrollmentDone);
  // Une attente qui dure devient un message. Sans cette borne, une sonde
  // silencieuse laissait la fenêtre blanche indéfiniment.
  const [startupStalled, setStartupStalled] = useState(false);

  const flow = useOnboardingFlow({
    readiness,
    hasOrganizationSession: campusSessionState !== null,
    isFirstRun,
    onFinished: () => {
      updateSetting("onboarding_completed", true).catch((e) => {
        console.warn("Failed to persist onboarding completion:", e);
      });
      setIsFirstRun(false);
    },
  });
  const direction = getLanguageDirection(i18n.language);
  const refreshAudioDevices = useSettingsStore(
    (state) => state.refreshAudioDevices,
  );
  const refreshOutputDevices = useSettingsStore(
    (state) => state.refreshOutputDevices,
  );
  const settingsError = useSettingsStore((state) => state.settingsError);
  const hasCompletedPostOnboardingInit = useRef(false);

  useEffect(() => {
    checkOnboardingStatus();
  }, []);

  // L'indicateur local dit ce qu'il a retenu, pas ce qui est vrai. Un poste
  // dont le secret a disparu — désinstallation, trousseau nettoyé, version qui
  // ne persistait rien — continuait de se croire enrôlé, et l'écran
  // d'invitation restait hors d'atteinte. Le backend tranche.
  //
  // Ce contrôle ne peut que **révéler** l'écran Lab, jamais le masquer : il
  // n'ajoute donc aucune attente devant le premier rendu.
  useEffect(() => {
    if (!IS_LAB_BUILD || !labEnrolled) return;
    let active = true;
    void invoke<boolean>("lab_connection_active")
      .then((connected) => {
        if (!active || connected) return;
        forgetLabEnrollment();
        setLabEnrolled(false);
      })
      .catch(() => {
        // Commande absente ou en échec : on ne dégrade pas un poste enrôlé
        // sur une incertitude.
      });
    return () => {
      active = false;
    };
  }, [labEnrolled]);

  // Borne l'attente de démarrage. On ne diagnostique rien ici : on constate
  // simplement qu'au-delà de ce délai, continuer à ne rien afficher n'apporte
  // plus rien à personne.
  useEffect(() => {
    const timer = window.setTimeout(
      () => setStartupStalled(true),
      STARTUP_STALL_MS,
    );
    return () => window.clearTimeout(timer);
  }, []);

  // Une session Organization peut déjà exister au lancement. Dans ce cas le
  // parcours de connexion ne se remonte pas, donc c'est l'application qui doit
  // amorcer l'identité, les policies et le catalogue de packages partagés.
  useEffect(() => {
    void refreshOrganizationConfig();
  }, []);

  // Ce premier appel ne se rejouait jamais : ce que l'organisation publiait
  // pendant que Nova tournait n'arrivait qu'au redemarrage suivant, sans que
  // rien ne l'annonce. Le guichet ci-dessous reprend la main ensuite.
  useOrganizationUpdates();
  // Un membre suspendu n'a plus accès à rien ; il le sait, et il le sait aussi
  // quand l'organisation le rétablit.
  const organizationSuspended = useOrganizationSuspension();
  // La DSI peut interdire le repli Personal : sans session, la connexion
  // s'impose alors de nouveau.
  const organizationSignInRequired = useOrganizationSignInRequired();

  // En mode campus, on informe le backend pour qu'il route les dictées vers le serveur.
  useEffect(() => {
    commands.setOrganizationMode(true).catch((e) => {
      console.warn("Failed to set campus mode:", e);
    });
  }, []);

  // Initialize RTL direction when language changes
  useEffect(() => {
    initializeRTL(i18n.language);
  }, [i18n.language]);

  // Initialize Enigo, shortcuts, and refresh audio devices when main app loads.
  // Les raccourcis sont enregistrés dès l'étape de première dictée (et pas
  // seulement à la fin) : sans ça, la dictée-test du premier lancement et
  // toute saisie de raccourci pendant le parcours échouaient silencieusement.
  useEffect(() => {
    const needsInit =
      flow.current === "firstDictation" ||
      flow.current === "smartSetup" ||
      (isFirstRun === false && flow.current === null);
    if (needsInit && !hasCompletedPostOnboardingInit.current) {
      hasCompletedPostOnboardingInit.current = true;
      Promise.all([
        commands.initializeEnigo(),
        commands.initializeShortcuts(),
      ]).catch((e) => {
        console.warn("Failed to initialize:", e);
      });
      refreshAudioDevices();
      refreshOutputDevices();
    }
  }, [flow.current, isFirstRun, refreshAudioDevices, refreshOutputDevices]);

  // Listen for recording errors from the backend and show a toast
  useEffect(() => {
    const unlisten = listen<RecordingErrorEvent>("recording-error", (event) => {
      const { error_type, detail } = event.payload;

      if (error_type === "microphone_permission_denied") {
        const currentPlatform = platform();
        const platformKey = `errors.micPermissionDenied.${currentPlatform}`;
        const description = t(platformKey, {
          defaultValue: t("errors.micPermissionDenied.generic"),
        });
        showAttentionToast("error", t("errors.micPermissionDeniedTitle"), {
          id: "errors.micPermissionDeniedTitle",
          description,
        });
      } else if (error_type === "no_input_device") {
        showAttentionToast("error", t("errors.noInputDeviceTitle"), {
          id: "errors.noInputDeviceTitle",
          description: t("errors.noInputDevice"),
        });
      } else {
        console.warn("Recording failed:", detail);
        showAttentionToast("error", t("errors.recordingUnavailableTitle"), {
          id: "errors.recordingUnavailableTitle",
        });
      }
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [t]);

  // Listen for paste failures and show a toast.
  // The technical error detail is logged to nova.log on the Rust side
  // (see actions.rs `error!("Failed to paste transcription: ...")`),
  // so we show a localized, user-friendly message here instead of the raw error.
  useEffect(() => {
    const unlisten = listen("paste-error", () => {
      showAttentionToast("error", t("errors.pasteFailedTitle"), {
        id: "errors.pasteFailedTitle",
        description: t("errors.pasteFailed"),
      });
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [t]);

  // Listen for transcription failures and show a toast.
  // The payload is the backend error message (also logged to nova.log).
  useEffect(() => {
    const unlisten = listen<string>("transcription-error", (event) => {
      console.warn("Transcription failed:", event.payload);
      showAttentionToast("error", t("errors.transcriptionFailedTitle"), {
        id: "errors.transcriptionFailedTitle",
      });
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [t]);

  useEffect(() => {
    const unlisten = listen<string>("dictionary-word-added", (event) => {
      toast.success(t("voiceCommands.added", { word: event.payload }), {
        duration: 1500,
      });
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [t]);

  // Reformulation trop longue (moteur local ou réseau bloqué) : le texte brut
  // a été collé côté Rust après POST_PROCESS_TIMEOUT. On le signale.
  useEffect(() => {
    const unlisten = listen("post-process-timeout", () => {
      showAttentionToast("warning", t("errors.postProcessFallbackTitle"), {
        description: t("errors.postProcessFallback"),
      });
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [t]);

  useEffect(() => {
    const unlisten = listen("post-process-fallback", () => {
      showAttentionToast("warning", t("errors.postProcessFallbackTitle"), {
        description: t("errors.postProcessFallback"),
      });
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [t]);

  // Session campus révoquée (401) : retour à l'onboarding.
  useEffect(() => {
    const unlisten = listen("campus-session-invalid", () => {
      // La session disparue, `useOrganizationStatus` la relit et le parcours
      // réintroduit de lui-même l'étape de connexion.
      // Les mots sont choisis avant d'effacer la session : c'est tant que le
      // contexte existe encore qu'on sait si l'on parle à une école.
      const description = t(currentOrganizationWordingKey("sessionExpired"));
      clearOrganizationSession()
        .then(() => {
          refreshOrganizationStatus();
          showAttentionToast("error", t("organization.sessionExpiredTitle"), {
            id: "organization.sessionExpiredTitle",
            description,
          });
        })
        .catch((e) => {
          console.error("Failed to clear campus session:", e);
          refreshOrganizationStatus();
        });
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [t]);

  // Serveur campus injoignable : repli local actif. Notification discrète,
  // dédupliquée (id fixe) et auto-masquée — pas de badge d'attention.
  useEffect(() => {
    const unlisten = listen("campus-server-unreachable", () => {
      toast.warning(t("organization.serverUnreachableTitle"), {
        id: "campus-server-unreachable",
        description: t("organization.serverUnreachable"),
        duration: 4000,
      });
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [t]);

  // Déconnexion demandée depuis la section Compte : retour à l'onboarding.
  useEffect(() => {
    const unlisten = listen("campus-logout-requested", () => {
      refreshOrganizationStatus();
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [refreshOrganizationStatus]);

  useEffect(() => {
    const unlisten = listen("notification-attention-seen", () => {
      markAttentionSeen();
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  // Le micro choisi dans les réglages n'existe plus : le micro par défaut est
  // utilisé à la place. Sans ce toast, le repli était invisible.
  useEffect(() => {
    const unlisten = listen<string>("microphone-not-found", (event) => {
      showAttentionToast("warning", t("errors.microphoneNotFoundTitle"), {
        description: t("errors.microphoneNotFound", { name: event.payload }),
      });
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [t]);

  // Mode CPU forcé (le pilote graphique a bloqué l'init du moteur lors d'un
  // lancement précédent) : informer une fois par ouverture de l'app, avec le
  // chemin de réactivation du GPU.
  useEffect(() => {
    commands
      .isTranscribeCpuOnlyMode()
      .then((cpuOnly) => {
        if (cpuOnly) {
          showAttentionToast("warning", t("errors.performanceReducedTitle"), {
            description: t("errors.performanceReduced"),
          });
        }
      })
      .catch(() => {});
  }, [t]);

  // Listen for model loading failures and show a toast
  useEffect(() => {
    const unlisten = listen<ModelStateEvent>("model-state-changed", (event) => {
      if (event.payload.event_type === "loading_failed") {
        showAttentionToast("error", t("errors.privateEngineUnavailable"), {
          id: "errors.privateEngineUnavailable",
        });
      }
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [t]);

  const revealMainWindowForPermissions = async () => {
    try {
      await commands.showMainWindowCommand();
    } catch (e) {
      console.warn("Failed to show main window for permission onboarding:", e);
    }
  };

  /**
   * Détermine une seule chose : s'agit-il d'une première ouverture ?
   *
   * Le reste du parcours est calculé depuis l'état système par
   * `useOnboardingFlow`. Un utilisateur qui se servait déjà de Nova est
   * reconnu par le réglage historique `onboarding_completed` (ou, en campus,
   * par une session valide) et ne verra jamais la présentation ni la
   * configuration initiale — seulement d'éventuelles étapes correctives.
   */
  const checkOnboardingStatus = async () => {
    try {
      const settingsResult = await commands.getAppSettings();
      const hasCompletedOnboarding =
        settingsResult.status === "ok" &&
        settingsResult.data.onboarding_completed === true;

      // Une session prouve que l'authentification est terminée, pas que le
      // parcours de première utilisation l'est. En cas de fermeture juste
      // après le SSO, Nova reprend donc à la préparation de la première dictée.
      const alreadyConfigured = hasCompletedOnboarding;
      reconcileWithLegacySetting(alreadyConfigured);
      // Un poste déjà configuré n'a pas besoin de la visite d'accueil.
      if (alreadyConfigured) markTourSeen();
      setIsFirstRun(!alreadyConfigured);

      // Une permission révoquée doit pouvoir être réaccordée : sur un
      // lancement démarré en arrière-plan, la fenêtre doit alors se montrer.
      if (alreadyConfigured) {
        const currentPlatform = platform();
        try {
          if (currentPlatform === "macos") {
            const [hasAccessibility, hasMicrophone] = await Promise.all([
              checkAccessibilityPermission(),
              checkMicrophonePermission(),
            ]);
            if (!hasAccessibility || !hasMicrophone) {
              await revealMainWindowForPermissions();
            }
          } else if (currentPlatform === "windows") {
            const status =
              await commands.getWindowsMicrophonePermissionStatus();
            if (status.supported && status.overall_access === "denied") {
              await revealMainWindowForPermissions();
            }
          }
        } catch (e) {
          console.warn("Failed to check permissions:", e);
        }
      }
    } catch (error) {
      console.error("Failed to check onboarding status:", error);
      // En cas d'échec de lecture, on traite comme une première ouverture :
      // mieux vaut un parcours de trop qu'une application inutilisable.
      setIsFirstRun(true);
    }
  };

  // Rendered once around every step below (including onboarding) so
  // toast.error() calls surface to the user. sonner renders via a portal, so
  // its position in the tree doesn't affect layout. Without this, errors during
  // onboarding (e.g. a model download failing because blob.handy.computer is
  // unreachable) are silently swallowed and the wizard just appears to "blink".
  const toaster = (
    <Toaster
      duration={NOTICE_DURATION_MS}
      // En bas à droite, il couvrait le bouton principal des dialogues.
      position="top-center"
      theme="system"
      icons={{
        success: <CircleCheck size={18} strokeWidth={2} aria-hidden="true" />,
        info: <Info size={18} strokeWidth={2} aria-hidden="true" />,
        warning: <TriangleAlert size={18} strokeWidth={2} aria-hidden="true" />,
        error: <CircleAlert size={18} strokeWidth={2} aria-hidden="true" />,
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "nova-pop rounded-card px-4 py-3 flex items-center gap-3 text-sm",
          // Le bouton d'action (« Voir les nouveautés ») restait du texte nu :
          // une pastille accentuée, comme « Essayer » sur la bulle.
          actionButton:
            "shrink-0 rounded-full border-0 bg-logo-primary px-3 py-1 text-xs font-semibold text-on-accent hover:brightness-110",
          title: "font-medium",
          description: "text-mid-gray",
          // Sans style (`unstyled`), la croix de fermeture restait un carré
          // noir par défaut (capture de Sash, 20/10).
          // `!` : les règles de sonner, hors couche, passent avant Tailwind.
          closeButton:
            "order-last ml-auto flex! size-7! shrink-0 items-center! justify-center! rounded-full border-0! bg-transparent! p-0! text-text-secondary! hover:text-text! hover:bg-mid-gray/10! [&>svg]:size-3.5",
        },
        closeButtonAriaLabel: t("common.close"),
      }}
    />
  );

  // ── Écran de démarrage
  //
  // Une seule décision, prise par une fonction pure et testée
  // (`@/lib/startupGate`). Elle a remplacé trois `return null` successifs :
  // tant qu'une sonde n'avait pas répondu, la racine ne rendait rien, et « ne
  // rien rendre » dans une WebView, c'est une fenêtre blanche que rien ne
  // distingue d'un plantage. Aucune branche ci-dessous ne renvoie plus `null`.
  const screen = startupScreen({
    isLabBuild: IS_LAB_BUILD,
    labEnrolled,
    isFirstRun,
    readinessLoaded: readiness.loaded,
    flowInitialized: flow.initialized,
    elapsedMs: startupStalled ? STARTUP_STALL_MS : 0,
  });

  // Le Lab passe devant tout : son écran ne dépend ni d'un modèle local, ni
  // d'un périphérique audio, ni d'une configuration Campus. Le code
  // d'invitation porte lui-même l'adresse et l'empreinte du serveur.
  if (screen === "lab") {
    return (
      <>
        {toaster}
        <LabJoin
          onEnrolled={() => {
            setLabEnrolled(true);
            refreshOrganizationStatus();
          }}
        />
      </>
    );
  }

  if (screen === "loading") {
    return (
      <>
        {toaster}
        <StartupLoading />
      </>
    );
  }

  if (screen === "stalled") {
    return (
      <>
        {toaster}
        <StartupStalled
          detail={
            settingsError ??
            (isFirstRun === null ? "getAppSettings" : "useSystemReadiness")
          }
        />
      </>
    );
  }

  // Select the content for the current step. The Toaster is rendered once, in a
  // stable wrapper around this node, so crossing between onboarding steps and
  // the main app never remounts it (which would drop any in-flight toast).
  let content: ReactNode;
  if (flow.current === "permissions") {
    content = <AccessibilityOnboarding onComplete={flow.next} />;
  } else if (flow.current === "campus") {
    content = (
      <OrganizationOnboarding
        flowContext="onboarding"
        onComplete={() => {
          refreshOrganizationStatus();
          flow.next();
        }}
      />
    );
  } else if (flow.current === "smartSetup") {
    content = customizing ? (
      <CustomizeStep
        stepIndex={flow.displayIndex}
        stepCount={flow.displayCount}
        onBack={() => setCustomizing(false)}
        onContinue={() => {
          setCustomizing(false);
          flow.next();
        }}
      />
    ) : (
      <SmartSetupStep
        readiness={readiness}
        stepIndex={flow.displayIndex}
        stepCount={flow.displayCount}
        onBack={flow.canGoBack ? flow.back : undefined}
        onAccept={flow.next}
        onCustomize={() => setCustomizing(true)}
      />
    );
  } else if (flow.current === "voiceCalibration") {
    content = (
      <VoiceCalibrationStep
        stepIndex={flow.displayIndex}
        stepCount={flow.displayCount}
        onBack={flow.canGoBack ? flow.back : undefined}
        onSkip={flow.skip}
        onDone={flow.next}
      />
    );
  } else if (flow.current === "writingStyles") {
    content = (
      <WritingStylesIntroStep
        stepIndex={flow.displayIndex}
        stepCount={flow.displayCount}
        onBack={flow.back}
        onContinue={flow.next}
        onSkip={flow.skip}
      />
    );
  } else if (flow.current === "apps") {
    content = (
      <AppsSetupStep
        stepIndex={flow.displayIndex}
        stepCount={flow.displayCount}
        onBack={flow.back}
        onContinue={flow.next}
        onSkip={flow.skip}
      />
    );
  } else if (flow.current === "firstDictation") {
    content = (
      <TutorialOnboarding
        stepIndex={flow.displayIndex}
        stepCount={flow.displayCount}
        onDone={flow.next}
      />
    );
  } else if (organizationSuspended) {
    // L'organisation a suspendu ce membre : écran bloquant, sans repli
    // Personal. Il se lève de lui-même quand `/api/me` répond de nouveau.
    content = <OrganizationSuspended />;
  } else if (organizationSignInRequired) {
    // La DSI interdit le repli Personal et ce poste n'a plus de session : la
    // connexion s'impose, au lancement comme en cours de session. Le parcours
    // relit le contexte en aboutissant, ce qui lève cet écran de lui-même.
    content = (
      <OrganizationOnboarding
        flowContext="settings"
        onComplete={() => {
          refreshOrganizationStatus();
        }}
      />
    );
  } else {
    content = (
      <AppShell
        dir={direction}
        activeSection={currentSection}
        onSectionChange={setCurrentSection}
        banner={
          <>
            <WhatsNewGate />
            <LexiconSuggestions />
            <AccessibilityPermissions />
          </>
        }
      >
        <FeatureTourGate onNavigate={setCurrentSection} />
        <Suspense
          fallback={
            <div className="flex justify-center py-16" role="status">
              <div className="w-7 h-7 border-2 border-accent border-t-transparent rounded-full animate-spin" />
            </div>
          }
        >
          {/* Une page nouvelle se pose : la clé rejoue le mouvement. */}
          <div key={currentSection} className="nova-rise">
            {renderSettingsContent(currentSection, setCurrentSection)}
          </div>
        </Suspense>
      </AppShell>
    );
  }

  return (
    <>
      {toaster}
      {content}
      {/* Monté hors du shell : la palette est déclenchée par un raccourci
          global et ne dépend d'aucun écran en particulier. */}
      <NovaCommandsHost />
    </>
  );
}

export default App;
