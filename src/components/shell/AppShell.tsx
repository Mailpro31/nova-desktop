import React, { useEffect, useRef } from "react";

import { Sidebar, type SidebarSection } from "../Sidebar";

interface AppShellProps {
  activeSection: SidebarSection;
  onSectionChange: (section: SidebarSection) => void;
  /** Bandeau d'alerte système, affiché au-dessus du contenu. */
  banner?: React.ReactNode;
  /** Direction d'écriture, `rtl` pour l'arabe et l'hébreu. */
  dir?: "ltr" | "rtl";
  children: React.ReactNode;
}

/**
 * Structure globale de l'application : barre latérale et zone de contenu.
 *
 * Deux invariants tiennent toute la cohérence des écrans :
 *
 * 1. **Une seule colonne de contenu.** Largeur maximale et marges sont fixées
 *    ici, pas dans les écrans. Un écran qui se centrerait lui-même sur la
 *    fenêtre entière dériverait de tous les autres.
 * 2. **Centrage optique après la barre latérale.** `mx-auto` s'applique à
 *    l'intérieur de `<main>`, qui commence après la barre — le contenu est donc
 *    centré dans la zone restante, jamais par rapport à la fenêtre.
 *
 * Les marges sont exprimées en pixels et non en unités `rem` : la base
 * typographique de Nova est à 15 px, un `px-8` Tailwind vaudrait 30 px et
 * casserait la grille de 4 px de la planche de fondation.
 */
export const AppShell: React.FC<AppShellProps> = ({
  activeSection,
  onSectionChange,
  banner,
  dir,
  children,
}) => {
  // Une page nouvelle commence en haut.
  const main = useRef<HTMLElement>(null);
  // Accolades obligatoires : `scrollTo` rend une promesse dans les WebView2
  // récentes, et React l'appellerait comme un nettoyage.
  useEffect(() => {
    main.current?.scrollTo(0, 0);
  }, [activeSection]);
  return (
    <div
      dir={dir}
      className="nova-sky flex h-screen cursor-default select-none overflow-hidden text-text"
    >
      <Sidebar
        activeSection={activeSection}
        onSectionChange={onSectionChange}
      />
      <main ref={main} className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[868px] px-[clamp(28px,6.5%,62px)] pb-12 pt-[34px]">
          {banner}
          {children}
        </div>
      </main>
    </div>
  );
};

export default AppShell;
