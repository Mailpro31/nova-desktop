import React, { useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { Building2 } from "@/components/icons/iconsax";
import OrganizationOnboarding from "@/components/onboarding/OrganizationOnboarding";
import { Row } from "@/components/ui/Menu";
import { useOrganizationStatus } from "@/hooks/useOrganizationStatus";

/**
 * Lier un compte à son organisation depuis les réglages.
 *
 * Sans cette ligne, quitter le premier lancement sans compte ne laissait plus
 * aucun chemin : « Mon école » est cachée tant qu'aucune organisation n'existe.
 * Elle monte le parcours du premier lancement, jamais un second. Une fois le
 * compte lié, « Mon école » prend le relais.
 */
export const OrganizationConnectionSettings: React.FC = () => {
  const { t } = useTranslation();
  const { session } = useOrganizationStatus();
  const [connecting, setConnecting] = useState(false);

  if (connecting) {
    return createPortal(
      <div className="nova-sky fixed inset-0 z-50 overflow-y-auto">
        <OrganizationOnboarding
          flowContext="settings"
          onComplete={() => setConnecting(false)}
        />
      </div>,
      document.body,
    );
  }
  if (session) return null;
  return (
    <Row
      icon={Building2}
      title={t("organizationConnection.connect")}
      hint={t("organizationConnection.description")}
      onClick={() => setConnecting(true)}
    />
  );
};
