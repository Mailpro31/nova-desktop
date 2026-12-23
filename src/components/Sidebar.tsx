import React, { lazy, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BookA,
  BookOpen,
  BookOpenText,
  Building2,
  Cog,
  GraduationCap,
  History,
  House,
  Link2,
  MessageSquareText,
  NotebookPen,
  Settings,
  Sparkles,
  Palette,
  Users,
  Wand2,
} from "@/components/icons/iconsax";
import HandyHand from "./icons/HandyHand";
import { useSettings } from "../hooks/useSettings";
import { useOrganizationStatus } from "../hooks/useOrganizationStatus";
import { useOrganization } from "../hooks/useOrganization";
import { useOrganizationContext } from "../hooks/useOrganizationContext";
import { useOrganizationWording } from "../hooks/useOrganizationWording";
import { sectionOpen } from "../lib/sectionVisibility";
import UpdateChecker from "./update-checker";

const ConnectionsSettings = lazy(() =>
  import("./settings/connections/ConnectionsSettings").then((module) => ({
    default: module.ConnectionsSettings,
  })),
);
const WordsSettings = lazy(() =>
  import("./settings/words/WordsSettings").then((module) => ({
    default: module.WordsSettings,
  })),
);
const ReaderSettings = lazy(() =>
  import("./settings/reader/ReaderSettings").then((module) => ({
    default: module.ReaderSettings,
  })),
);
const HomeSettings = lazy(() =>
  import("./settings/home/HomeSettings").then((module) => ({
    default: module.HomeSettings,
  })),
);
const ConfigurationSettings = lazy(() =>
  import("./settings/configuration/ConfigurationSettings").then((module) => ({
    default: module.ConfigurationSettings,
  })),
);
const PostProcessingSettings = lazy(() =>
  import("./settings/post-processing/OrganizationStylesSettings").then(
    (module) => ({
      default: module.OrganizationStylesSettings,
    }),
  ),
);
const HistorySettings = lazy(() =>
  import("./settings/history/HistorySettings").then((module) => ({
    default: module.HistorySettings,
  })),
);
const StructuredNotesSettings = lazy(() =>
  import("./settings/notes/StructuredNotesSettings").then((module) => ({
    default: module.StructuredNotesSettings,
  })),
);
const MeetingSettings = lazy(() =>
  import("./settings/meeting/MeetingSettings").then((module) => ({
    default: module.MeetingSettings,
  })),
);
const OrganizationAiSkills = lazy(() =>
  import("./settings/ai-skills/OrganizationAiSkills").then((module) => ({
    default: module.OrganizationAiSkills,
  })),
);

const AiSkillsSettings = lazy(() =>
  import("./settings/ai-skills/AiSkillsSettings").then((module) => ({
    default: module.AiSkillsSettings,
  })),
);
const LearnSettings = lazy(() =>
  import("./settings/learn/LearnSettings").then((module) => ({
    default: module.LearnSettings,
  })),
);
const OrganizationSettings = lazy(() =>
  import("./settings/organization/OrganizationSettings").then((module) => ({
    default: module.OrganizationSettings,
  })),
);

export type SidebarSection = keyof typeof SECTIONS_CONFIG;

interface IconProps {
  width?: number | string;
  height?: number | string;
  size?: number | string;
  className?: string;
  [key: string]: any;
}

interface SectionConfig {
  labelKey: string;
  campusLabelKey: string | undefined;
  icon: React.ComponentType<IconProps>;
  component: React.ComponentType;
  enabled: (settings: any) => boolean;
}

/**
 * Entrée toujours présente. Typée comme un prédicat de `SectionConfig`, qui
 * reçoit les réglages : les deux barres appellent `enabled(settings)` sur
 * chaque entrée, y compris celles qui n'en ont pas besoin.
 */
const always: SectionConfig["enabled"] = () => true;

export const SECTIONS_CONFIG = {
  home: {
    labelKey: "sidebar.home",
    campusLabelKey: undefined,
    icon: House,
    component: HomeSettings,
    enabled: always,
  },
  learn: {
    // Learn — les trois piliers, les micro-leçons, la progression.
    //
    // C'est la capacité `learning` qui décide, et une policy peut la fermer.
    labelKey: "sidebar.learn",
    campusLabelKey: undefined,
    icon: GraduationCap,
    component: LearnSettings,
    enabled: always,
  },
  aiskills: {
    // La palette Nova Commands et le catalogue de skills intégrés. Cet écran
    // portait le libellé « Learn » alors qu'il en ouvrait un autre : deux
    // entrées disaient « AI Skills » et une troisième promettait Learn sans
    // le montrer. Chaque entrée nomme désormais ce qu'elle ouvre.
    labelKey: "sidebar.novaCommands",
    campusLabelKey: undefined,
    icon: BookOpen,
    component: AiSkillsSettings,
    // Toute organisation. Le catalogue que cet écran présente n'est pas fourni
    // par un établissement : ce sont `NOVA_COMMAND_SKILLS` et `ASK_NOVA`,
    // intégrés à l'application, le même code pour tout le monde. Réserver
    // l'entrée à l'éducation laissait une entreprise avec des commandes qui
    // fonctionnent et aucun écran pour les documenter. Ce qui la ferme est la
    // capacité `commands`, que l'organisation gouverne.
    enabled: always,
  },
  aiskilltools: {
    // Les vraies actions IA, exécutables. Distinctes de l'apprentissage :
    // « apprendre à écrire une consigne » et « appliquer une consigne » ne se
    // cherchent pas au même moment.
    labelKey: "sidebar.aiSkills",
    campusLabelKey: undefined,
    icon: Wand2,
    component: OrganizationAiSkills,
    // Toute organisation : le catalogue vient des Organization Packages, qu'une
    // école et une entreprise publient de la même façon.
    enabled: always,
  },
  configuration: {
    labelKey: "sidebar.configuration",
    campusLabelKey: "sidebar.settings",
    icon: Cog,
    component: ConfigurationSettings,
    enabled: always,
  },
  postprocessing: {
    labelKey: "sidebar.postProcessing",
    campusLabelKey: "sidebar.styles",
    icon: Sparkles,
    component: PostProcessingSettings,
    enabled: always,
  },
  prompts: {
    // Les prompts écrits par le Style prompt, retrouvés sans fouiller
    // l'historique. Juste après Styles : c'est un Style qui les produit.
    labelKey: "sidebar.prompts",
    campusLabelKey: undefined,
    icon: MessageSquareText,
    component: HistorySettings,
    enabled: always,
  },
  notes: {
    // Notes structurées : des notes brutes rangées selon leur type. Juste
    // après Prompts, l'autre catégorie qui transforme ce qu'on dicte.
    labelKey: "sidebar.structuredNotes",
    campusLabelKey: undefined,
    icon: NotebookPen,
    component: StructuredNotesSettings,
    enabled: always,
  },
  meeting: {
    // Mode réunion : capture des autres participants, puis compte rendu.
    // Débloqué pour toute organisation côté Rust — `organization_unlocks()`
    // rend `true` avant tout contrôle de palier. L'entrée manquait pourtant
    // dans la liste ci-dessous, si bien qu'aucun écran ne menait au moteur.
    labelKey: "sidebar.meeting",
    campusLabelKey: undefined,
    icon: Users,
    component: MeetingSettings,
    enabled: always,
  },
  organization: {
    labelKey: "sidebar.organization",
    campusLabelKey: undefined,
    icon: Building2,
    component: OrganizationSettings,
    // Atteinte par le bloc bas de la barre latérale, pas par la liste
    // principale — l'établissement est accessible sans être une destination
    // de premier plan.
    enabled: () => false,
  },
  words: {
    labelKey: "sidebar.words",
    campusLabelKey: undefined,
    icon: BookA,
    component: WordsSettings,
    enabled: always,
  },
  connections: {
    // Les applications reliées à Nova : l'emploi du temps d'abord (n° 25, 33).
    labelKey: "sidebar.connections",
    campusLabelKey: undefined,
    icon: Link2,
    component: ConnectionsSettings,
    enabled: always,
  },
  reader: {
    // Le Lecteur Nova (1.6) : un document lu à voix haute, le mot surligné.
    labelKey: "sidebar.reader",
    campusLabelKey: undefined,
    icon: BookOpenText,
    component: ReaderSettings,
    enabled: always,
  },
  history: {
    labelKey: "sidebar.history",
    campusLabelKey: undefined,
    icon: History,
    component: HistorySettings,
    enabled: always,
  },
} as const satisfies Record<string, SectionConfig>;

/**
 * Destinations principales d'un poste d'organisation — quatre ou cinq, pas
 * davantage. L'organisation et les réglages vivent dans le bloc bas, séparés
 * visuellement : accessibles en permanence sans occuper le même rang.
 */
// La navigation suit cette liste, pas l'ensemble des sections declarees :
// ajouter une entree a `SECTIONS_CONFIG` ne suffit pas a la faire apparaitre
// ici. C'est volontaire — l'ordre compte — mais c'est aussi ce qui a fait
// disparaitre « AI Skills » lors de la recette de la Phase 31B.
//
// L'ordre est fixe ; la visibilite de chaque entree reste decidee par son
// `enabled`, ce qui retire « Learn » a une organisation qui n'est pas un
// etablissement sans qu'une seconde liste ait a etre tenue a jour.
// Cinq pages, une tâche par page (menu choisi par Sash le 23/12). Lecteur,
// Apprendre, AI Skills, Nova Commands, Prompts, Notes et Réunion restent
// déclarés plus haut, mais ne sont plus proposés : les remettre dans cette
// liste suffit à les rouvrir.
const ORGANIZATION_PRIMARY: SidebarSection[] = [
  "home",
  "history",
  "postprocessing",
  "words",
  "connections",
];

interface NavItemProps {
  label: string;
  icon: React.ComponentType<IconProps>;
  active: boolean;
  title?: string;
  className?: string;
  onClick: () => void;
  children?: React.ReactNode;
}

const NavItem: React.FC<NavItemProps> = ({
  label,
  icon: Icon,
  active,
  title,
  className = "",
  onClick,
  children,
}) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    aria-current={active ? "page" : undefined}
    className={`relative flex h-10 w-full shrink-0 cursor-pointer items-center gap-[11px] rounded-chip px-3 text-start text-[15px] transition-colors duration-[120ms] focus-visible:outline-2 focus-visible:outline-accent ${
      active ? "font-[640] text-text" : "text-text-secondary hover:bg-hover"
    } ${className}`}
  >
    <Icon size={20} aria-hidden="true" className="shrink-0" />
    <span className="truncate">{label}</span>
    {children}
  </button>
);

interface SidebarProps {
  activeSection: SidebarSection;
  onSectionChange: (section: SidebarSection) => void;
}

/**
 * Vrai quand la section figure dans la navigation de ce poste : listée, prévue
 * pour les réglages courants, et sa capacité ouverte par l'organisation. La
 * barre latérale et la visite guidée lisent ce seul prédicat.
 */
export function useIsSectionVisible(): (id: SidebarSection) => boolean {
  const { settings } = useSettings();
  const { capabilities } = useOrganizationContext();
  return (id) =>
    ORGANIZATION_PRIMARY.includes(id) &&
    SECTIONS_CONFIG[id].enabled(settings) &&
    sectionOpen(id, capabilities);
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeSection,
  onSectionChange,
}) => {
  const { t } = useTranslation();
  const isVisible = useIsSectionVisible();
  const organization = useOrganization();
  const wording = useOrganizationWording();
  const { connection } = useOrganizationStatus();

  // La pastille glisse jusqu'à la page ouverte : un seul élément se déplace.
  const nav = useRef<HTMLElement>(null);
  const [pillY, setPillY] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = nav.current;
    if (!element) return;
    const place = () =>
      setPillY(
        element.querySelector<HTMLElement>("[aria-current=page]")?.offsetTop ??
          null,
      );
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, [activeSection, organization]);

  return (
    <nav
      ref={nav}
      className="relative flex h-full w-[212px] shrink-0 flex-col gap-[3px] overflow-y-auto border-e border-edge bg-sidebar px-[11px] pb-3.5 pt-[18px]"
    >
      <div className="flex items-center gap-2.5 px-2.5 pb-5">
        <HandyHand width={24} height={24} />
        {/* eslint-disable-next-line i18next/no-literal-string */}
        <span className="text-[16.5px] font-[650] tracking-[-0.02em] text-text">
          Nova
        </span>
      </div>

      {pillY !== null && (
        <span
          aria-hidden="true"
          className="absolute inset-x-[11px] top-0 h-10 rounded-chip bg-inset shadow-[inset_0_1px_0_var(--color-edge),0_6px_16px_-8px_var(--color-shade)] transition-transform duration-[460ms] ease-spring"
          style={{ transform: `translateY(${pillY}px)` }}
        />
      )}

      {ORGANIZATION_PRIMARY.filter(isVisible).map((id) => {
        const config = SECTIONS_CONFIG[id];
        return (
          <NavItem
            key={id}
            icon={config.icon}
            label={t(config.campusLabelKey ?? config.labelKey)}
            active={activeSection === id}
            onClick={() => onSectionChange(id)}
            className={id === "postprocessing" ? "mt-3.5" : ""}
          />
        );
      })}

      <div className="flex-1" />

      <UpdateChecker />

      {organization && (
        <NavItem
          icon={Building2}
          label={wording("mine")}
          title={organization.name}
          active={activeSection === "organization"}
          onClick={() => onSectionChange("organization")}
        >
          <span
            aria-hidden="true"
            className={`ms-auto size-2 shrink-0 rounded-full ${
              connection === "connected"
                ? "bg-success"
                : connection === "local"
                  ? "bg-warning"
                  : "bg-mid-gray"
            }`}
          />
          <span className="sr-only">
            {connection === "local"
              ? t("organization.status.localActive")
              : t("organization.organization.managedBy", {
                  organization: organization.shortName,
                })}
          </span>
        </NavItem>
      )}
      <NavItem
        icon={Settings}
        label={t("sidebar.settings")}
        active={activeSection === "configuration"}
        onClick={() => onSectionChange("configuration")}
      />
    </nav>
  );
};
