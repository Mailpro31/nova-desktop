import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { emit } from "@tauri-apps/api/event";

import { PageHeader } from "../../shell/PageHeader";
import { DiagnosticReport } from "./DiagnosticReport";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Card, Row, SectionLabel } from "../../ui/Menu";
import {
  Blocks,
  BookA,
  Building2,
  History,
  Mic,
  PencilLine,
  type IconType,
} from "@/components/icons/iconsax";
import { CAMPUS_CAPABILITIES, DATA_ROWS } from "./organizationCapabilities";
import { useOrganizationStatus } from "../../../hooks/useOrganizationStatus";
import { useOrganization } from "../../../hooks/useOrganization";
import { useOrganizationWording } from "../../../hooks/useOrganizationWording";
import { commands } from "@/bindings";
import { clearOrganizationSession } from "@/lib/organizationSession";
import {
  accountRoleLabels,
  type AccountRoleLabels,
} from "@/lib/organization/accountRoles";
import type { WordingId } from "@/lib/organization/wording";
import { memberGroupLabels } from "@/lib/organization/memberGroups";
import { useOrganizationStore } from "@/stores/organizationStore";

interface Profile {
  roles: AccountRoleLabels;
  cohort: string;
}

/**
 * Description de chaque capacité, dans le vocabulaire de l'organisation : ce
 * sont elles qui disaient « le serveur de votre établissement » à tout le monde.
 */
const CAPABILITY_WORDING: Record<string, WordingId> = {
  transcription: "transcriptionDescription",
  rewriting: "rewritingDescription",
  vocabulary: "vocabularyDescription",
  formatting: "formattingDescription",
};

const DATA_ICONS: Record<string, IconType> = {
  audio: Mic,
  text: PencilLine,
  vocabulary: BookA,
  history: History,
  appName: Blocks,
};

/**
 * Page « Organisation » — ce que l'organisation fournit à ce poste.
 *
 * Elle répond à cinq questions et s'arrête là : à quelle organisation suis-je
 * relié, dans quel état est cette liaison, que fournit-elle, que se passe-t-il
 * hors ligne, et où vont mes données.
 *
 * **Ce n'est pas une console d'administration.** Le serveur possède bien des
 * points de terminaison d'administration et une interface web dédiée ; les
 * exposer ici transformerait l'application en outil de gestion, et
 * afficherait des commandes que le membre n'a pas le droit d'exécuter.
 *
 * Aucun nom d'organisation n'est codé en dur : tout vient de `/api/me`. Le
 * vocabulaire suit la nature annoncée par le serveur — seule une école lit
 * « établissement » et « Campus ».
 */
export const OrganizationSettings: React.FC = () => {
  const { t } = useTranslation();
  const word = useOrganizationWording();
  // Le texte et l'audio partent aussi chez le fournisseur d'IA en ligne de l'école :
  // « serveur de l'établissement » seul serait faux (dossier RGPD).
  const externalAi = useOrganizationStore(
    (state) => state.config?.processing_location === "external_ai_provider",
  );
  const { session, connection, serverName, refresh } = useOrganizationStatus();
  const organization = useOrganization();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [showProvides, setShowProvides] = useState(false);
  // Relu par le store à chaque changement annoncé par le serveur.
  const member = useOrganizationStore(
    (state) => state.serverIdentity?.member ?? null,
  );
  const groupLabels = memberGroupLabels(member);
  const groupsHidden = member !== null && !member.groupsVisible;

  useEffect(() => {
    if (!session) {
      setProfile(null);
      return;
    }
    let cancelled = false;
    commands
      .getOrganizationMe()
      .then((result) => {
        if (cancelled || result.status !== "ok") return;
        setProfile({
          roles: accountRoleLabels(result.data),
          cohort: result.data.cohort,
        });
      })
      .catch(() => {
        // Profil illisible : les lignes correspondantes disparaissent plutôt
        // que d'afficher un rôle inventé.
      });
    return () => {
      cancelled = true;
    };
  }, [session]);

  const logout = async () => {
    setConfirmLogout(false);
    await clearOrganizationSession();
    await emit("campus-session-changed");
    refresh();
  };

  const details = [
    session?.email,
    // Masqués par l'organisation, ni groupes ni cohorte.
    groupLabels.length > 0
      ? groupLabels.join(", ")
      : !groupsHidden && profile?.cohort,
  ].filter(Boolean);
  const status =
    connection === "connected"
      ? { text: t("organization.connected"), color: "text-success" }
      : connection === "local"
        ? {
            text: t("organization.status.localActive"),
            color: "text-warning",
          }
        : {
            text: t("organization.account.checking"),
            color: "text-text-secondary",
          };

  return (
    <>
      <PageHeader
        title={word("mine")}
        description={t("organization.pageDescription")}
      />

      <Card>
        <Row
          icon={Building2}
          // Dérivé du nom d'hôte, le nom resterait une supposition : on montre
          // alors le serveur comme une donnée.
          title={
            organization?.authoritative
              ? organization.name
              : (serverName ??
                organization?.name ??
                t("organization.organization.title"))
          }
          hint={details.join(" · ")}
          onClick={() => setShowProvides(true)}
        >
          <span
            role="status"
            className={`flex shrink-0 items-center gap-1.5 text-[13px] font-[610] ${status.color}`}
          >
            <span
              aria-hidden="true"
              className="h-2 w-2 rounded-full bg-current"
            />
            {status.text}
          </span>
        </Row>
      </Card>

      <SectionLabel>{t("organization.data.title")}</SectionLabel>
      <Card>
        {DATA_ROWS.map((row) => (
          <Row key={row.id} icon={DATA_ICONS[row.id]} title={t(row.labelKey)}>
            <span className="max-w-[55%] text-end text-text-secondary">
              {row.location === "device"
                ? t("organization.data.onDevice")
                : word("dataOnServer") +
                  (externalAi ? t("organization.data.thenOnlineAi") : "")}
            </span>
          </Row>
        ))}
      </Card>
      {/* Formulation strictement descriptive : aucune promesse de
          chiffrement, de conformité ni de non-conservation, faute de
          garantie technique vérifiable depuis l'application. */}
      <p className="ms-1 mt-2 text-[13px] leading-relaxed text-text-secondary">
        {word("dataNote")}
      </p>

      <SectionLabel>{t("organization.accountTitle")}</SectionLabel>
      <Card>
        <DiagnosticReport />
        {session && (
          <Row
            danger
            title={t("organization.account.logout")}
            onClick={() => setConfirmLogout(true)}
          />
        )}
      </Card>

      <Dialog
        open={showProvides}
        onOpenChange={setShowProvides}
        title={word("providesTitle")}
        closeLabel={t("common.close")}
      >
        {/* Serveur injoignable : la liste décrit ce qui reviendra, pas ce qui
            marche à cet instant. */}
        {connection === "local" && (
          <p className="mb-2 text-sm text-warning">{word("providesPaused")}</p>
        )}
        <div className="divide-y divide-hairline">
          {CAMPUS_CAPABILITIES.map((capability) => {
            const wording = CAPABILITY_WORDING[capability.id];
            return (
              <Row
                key={capability.id}
                title={t(capability.titleKey)}
                hint={wording ? word(wording) : t(capability.descriptionKey)}
              />
            );
          })}
          <Row
            title={t("organization.offline.title")}
            hint={t("organization.offline.body")}
          />
          {/* Rôle et accès n'existent que si le serveur les renseigne. */}
          {profile?.roles.memberType && (
            <Row
              title={t("organization.account.role")}
              value={t(profile.roles.memberType)}
            />
          )}
          {profile?.roles.securityRole && (
            <Row
              title={t("organization.account.access")}
              value={t(profile.roles.securityRole)}
            />
          )}
        </div>
      </Dialog>

      {/* Se déconnecter oblige à refaire l'authentification : le coût est
          réel, la confirmation est justifiée. */}
      <Dialog
        open={confirmLogout}
        onOpenChange={setConfirmLogout}
        title={word("logoutConfirmTitle")}
        description={word("logoutConfirmDescription")}
        closeLabel={t("common.close")}
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setConfirmLogout(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button variant="danger" size="sm" onClick={() => void logout()}>
              {t("organization.account.logoutConfirmButton")}
            </Button>
          </div>
        }
      >
        <></>
      </Dialog>
    </>
  );
};

export default OrganizationSettings;
