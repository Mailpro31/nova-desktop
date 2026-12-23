import React from "react";
import { useTranslation } from "react-i18next";

import { Plus, Sparkles } from "@/components/icons/iconsax";
import { styleColor } from "@/lib/styleColors";
import { MenuItem, MenuLabel, MenuRow, MenuSeparator } from "../../ui/Menu";
import { useStyles } from "../post-processing/useStyles";

export const StyleDot: React.FC<{ id: string }> = ({ id }) => (
  <span
    aria-hidden="true"
    className="h-3.5 w-3.5 shrink-0 rounded-full shadow-[inset_0_0_0_1px_var(--color-edge)]"
    style={{ background: styleColor(id) }}
  />
);

/** Le Style de la prochaine dictée, sans quitter l'accueil. */
export const StyleRow: React.FC<{ onCreate: () => void }> = ({ onCreate }) => {
  const { t } = useTranslation();
  const { styles, activeId, select } = useStyles();
  const active = styles.find((style) => style.id === activeId);

  return (
    <MenuRow
      icon={Sparkles}
      title={t("home.active.style")}
      value={active?.name ?? t("home.active.styleAutomatic")}
    >
      {(close) => {
        const choose = (id: string) => {
          select(id);
          close();
        };
        return (
          <>
            <MenuLabel>{t("home.style.next")}</MenuLabel>
            <MenuItem
              media={<StyleDot id="auto" />}
              title={t("home.active.styleAutomatic")}
              hint={t("home.style.automaticHint")}
              selected={!active}
              onClick={() => choose("auto")}
            />
            {styles
              .filter((style) => !style.disabledByOrganization)
              .map((style) => (
                <MenuItem
                  key={style.id}
                  media={<StyleDot id={style.id} />}
                  title={style.name}
                  selected={style.id === activeId}
                  onClick={() => choose(style.id)}
                />
              ))}
            <MenuSeparator />
            <MenuItem
              icon={Plus}
              title={t("home.style.create")}
              onClick={onCreate}
            />
          </>
        );
      }}
    </MenuRow>
  );
};
