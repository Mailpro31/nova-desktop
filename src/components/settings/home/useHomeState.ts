import { useEffect, useState } from "react";

import {
  commands,
  events,
  type DictationErrorKind,
  type DictationState,
  type HistoryEntry,
} from "@/bindings";
import { useOrganizationStatus } from "../../../hooks/useOrganizationStatus";
import { useDictationState } from "../../../hooks/useDictationState";
import { useSystemReadiness } from "../../../hooks/useSystemReadiness";
import type { OrbState } from "./NovaOrb";
import type { SidebarSection } from "../../Sidebar";

/**
 * Situation du héros, dérivée de l'état système réel.
 *
 * L'ordre du calcul est l'ordre de gravité : ce qui empêche de dicter passe
 * avant ce qui le dégrade, qui passe avant ce qui va bien.
 *
 * Une dictée en cours passe **avant tout le reste** : c'est le seul moment où
 * l'utilisateur regarde l'écran en attendant quelque chose. Une permission
 * manquante peut patienter six secondes.
 *
 * L'état vient de `dictation-state`, diffusé par le moteur. L'accueil le
 * reflète et ne le pilote pas.
 */
export type HeroSituation =
  | "listening"
  | "processing"
  | "insertionFailed"
  | "checking"
  | "permissionsNeeded"
  | "microphoneMissing"
  | "shortcutMissing"
  | "organizationSignedOut"
  | "organizationLocal"
  | "ready";

export interface ChecklistItem {
  id: string;
  labelKey: string;
  done: boolean;
  /** Destination atteinte au clic ; absente quand rien n'y mène utilement. */
  target?: SidebarSection;
}

export interface HomeState {
  loaded: boolean;
  situation: HeroSituation;
  orb: OrbState;
  /** Raccourci de dictée, `null` s'il n'en existe aucun. */
  shortcut: string | null;
  /** Hôte du serveur d'organisation, `null` hors mode Organization. */
  serverName: string | null;
  /** L'organisation a suspendu ce membre : Nova Local le dit, sans accuser le réseau. */
  organizationSuspended: boolean;
  lastEntry: HistoryEntry | null;
  checklist: ChecklistItem[];
  /** `true` tant que la liste apporte encore quelque chose. */
  showChecklist: boolean;
  /** Accueil pédagogique tant que l'utilisateur n'a pas pris ses marques. */
  isNewUser: boolean;
}

/** En dessous de ce reste, la liste a fait son travail et s'efface. */
const CHECKLIST_HIDE_WHEN_REMAINING = 0;

export function useHomeState(): HomeState {
  const readiness = useSystemReadiness();
  const dictation = useDictationState();
  const { session, connection, serverName } = useOrganizationStatus();

  const [lastEntry, setLastEntry] = useState<HistoryEntry | null>(null);
  useEffect(() => {
    const load = async () => {
      const result = await commands.getHistoryEntries(null, 1);
      if (result.status === "ok") setLastEntry(result.data.entries[0] ?? null);
    };
    void load().catch(console.error);
    const unlisten = events.historyUpdatePayload.listen(() => {
      void load().catch(console.error);
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  const situation = deriveSituation({
    dictation: dictation.state,
    dictationError: dictation.error,
    loaded: readiness.loaded,
    permissions: readiness.permissions,
    microphoneName: readiness.microphoneName,
    shortcut: readiness.shortcut,
    // Suspendu ou hors ligne, la dictée passe par Nova Local : dégradé, jamais
    // bloquant.
    organizationLocal:
      connection === "local" || readiness.organizationSuspended,
    organizationSignedOut: readiness.organizationSignedOut,
  });

  const checklist: ChecklistItem[] = [];
  checklist.push({
    id: "campus_connected",
    labelKey: "home.checklist.organization",
    done: session !== null,
  });
  checklist.push(
    {
      id: "voice_ready",
      labelKey: "home.checklist.voice",
      done:
        readiness.permissions === "ready" && readiness.microphoneName !== null,
      target: "configuration",
    },
    {
      id: "first_dictation",
      labelKey: "home.checklist.firstDictation",
      done: readiness.hasDictated,
    },
  );

  const remaining = checklist.filter((item) => !item.done).length;
  const showChecklist =
    readiness.loaded && remaining > CHECKLIST_HIDE_WHEN_REMAINING;

  return {
    loaded: readiness.loaded,
    situation,
    orb: ORB_BY_SITUATION[situation],
    shortcut: readiness.shortcut,
    // Nommé pour que le repli local cesse d'être muet : « Nova Local est actif »
    // ne dit pas quel serveur ne répond pas, et laisse croire à un choix.
    serverName,
    organizationSuspended: readiness.organizationSuspended,
    lastEntry,
    checklist,
    showChecklist,
    // « Nouveau » se lit dans l'usage, pas dans un drapeau : quelqu'un qui a
    // déjà dicté connaît le geste et n'a plus besoin qu'on le lui explique.
    isNewUser: !readiness.hasDictated,
  };
}

interface SituationInput {
  dictation: DictationState;
  dictationError: DictationErrorKind | null;
  loaded: boolean;
  permissions: string;
  microphoneName: string | null;
  shortcut: string | null;
  organizationLocal: boolean;
  /** Poste Organization sans session : la dictée continue en Personal. */
  organizationSignedOut: boolean;
}

/** Exporté pour être testable sans monter React ni la couche Tauri. */
export function deriveSituation(input: SituationInput): HeroSituation {
  // Ce qui se passe maintenant prime sur ce qui manque en général.
  if (input.dictation === "listening") return "listening";
  if (input.dictation === "processing") return "processing";
  if (input.dictation === "error") {
    // Un micro défaillant est déjà couvert par les situations ci-dessous, et
    // avec une consigne plus complète. Seul l'échec d'insertion apporte ici
    // une information que rien d'autre ne donne : le texte est récupérable.
    if (input.dictationError === "insertion") return "insertionFailed";
  }
  if (!input.loaded) return "checking";
  if (input.permissions === "action-needed") return "permissionsNeeded";
  if (input.microphoneName === null) return "microphoneMissing";
  if (!input.shortcut) return "shortcutMissing";
  // Déconnecté de l'organisation : Nova fonctionne en Personal, et il y a une
  // action à proposer — se reconnecter. Dégradé, jamais bloquant.
  if (input.organizationSignedOut) return "organizationSignedOut";
  // Dégradé, pas bloquant : la dictée fonctionne toujours en local.
  if (input.organizationLocal) return "organizationLocal";
  return "ready";
}

const ORB_BY_SITUATION: Record<HeroSituation, OrbState> = {
  listening: "listening",
  processing: "processing",
  insertionFailed: "attention",
  checking: "checking",
  permissionsNeeded: "attention",
  microphoneMissing: "attention",
  shortcutMissing: "attention",
  organizationSignedOut: "degraded",
  organizationLocal: "degraded",
  ready: "ready",
};
