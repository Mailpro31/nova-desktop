import React from "react";
import { useTranslation } from "react-i18next";

import type { AppChoice } from "@/bindings";
import { Category, Globe, Plus, X } from "@/components/icons/iconsax";
import {
  isSite,
  KNOWN_SITES,
  nameOfApp,
  siteOf,
  useAppChoices,
} from "@/lib/appChoices";
import { Popover } from "./Menu";
import { SearchList } from "./SearchList";

/** Le logo d'une application ou d'un site, ou un dessin neutre. */
export const AppMark: React.FC<{ id: string; choices: AppChoice[] }> = ({
  id,
  choices,
}) => {
  const icon = [...choices, ...KNOWN_SITES].find(
    (choice) => choice.icon && choice.id.toLowerCase() === id.toLowerCase(),
  )?.icon;
  if (icon)
    return (
      <img
        src={icon}
        alt=""
        loading="lazy"
        className="h-5 w-5 shrink-0 object-contain"
      />
    );
  const Icon = isSite(id) ? Globe : Category;
  return <Icon size={20} aria-hidden="true" className="shrink-0" />;
};

/** Une application choisie : son logo, son nom, et de quoi la retirer. */
export const AppChip: React.FC<{
  id: string;
  choices: AppChoice[];
  label: string;
  onRemove: () => void;
}> = ({ id, choices, label, onRemove }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    onClick={onRemove}
    className="nova-press flex max-w-full cursor-pointer items-center gap-2 rounded-full bg-inset py-1.5 pe-2.5 ps-3 text-sm text-text hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
  >
    <AppMark id={id} choices={choices} />
    <span className="min-w-0 truncate">{nameOfApp(id, choices)}</span>
    <X size={14} aria-hidden="true" className="shrink-0" />
  </button>
);

/**
 * Choisir des applications ou des sites sans rien écrire : la liste du poste,
 * les sites courants, ou une adresse collée.
 */
export const AppPicker: React.FC<{
  value: string[];
  onChange: (value: string[]) => void;
  /** Une seule application : un nouveau choix remplace l'ancien. */
  single?: boolean;
}> = ({ value, onChange, single }) => {
  const { t } = useTranslation();
  const choices = useAppChoices();
  const known = new Set(choices.map(({ id }) => id));
  const option = (choice: AppChoice, group: string) => ({
    value: choice.id,
    label: choice.name,
    hint: isSite(choice.id) ? choice.id.slice("https://".length) : undefined,
    media: <AppMark id={choice.id} choices={choices} />,
    group,
  });
  const options = [
    ...choices
      .filter(({ open }) => open)
      .map((choice) => option(choice, t("styles.apps.open"))),
    ...KNOWN_SITES.filter(({ id }) => !known.has(id)).map((choice) =>
      option(choice, t("styles.apps.sites")),
    ),
    ...choices
      .filter(({ open }) => !open)
      .map((choice) => option(choice, t("styles.apps.installed"))),
  ].filter((item) => !value.includes(item.value));

  return (
    <div className="flex flex-wrap items-center gap-2">
      {value.map((id) => (
        <AppChip
          key={id}
          id={id}
          choices={choices}
          label={`${t("common.delete")} : ${nameOfApp(id, choices)}`}
          onRemove={() => onChange(value.filter((other) => other !== id))}
        />
      ))}
      {!(single && value.length > 0) && (
        <Popover
          fromStart
          label={t("styles.rules.add")}
          trigger={(props) => (
            <button
              {...props}
              className="nova-press flex cursor-pointer items-center gap-2 rounded-full border border-dashed border-hairline-strong py-1.5 pe-3.5 ps-3 text-sm font-[610] text-text hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Plus size={18} aria-hidden="true" />
              {t("styles.rules.add")}
            </button>
          )}
        >
          {(close) => (
            <SearchList
              placeholder={t("styles.apps.search")}
              emptyLabel={t("styles.apps.none")}
              options={options}
              selected=""
              fromQuery={(query) => {
                const site = siteOf(query);
                return site &&
                  !value.includes(site) &&
                  !options.some((item) => item.value === site)
                  ? option(
                      {
                        id: site,
                        name: nameOfApp(site, choices),
                        icon: null,
                        open: false,
                      },
                      t("styles.apps.sites"),
                    )
                  : null;
              }}
              onSelect={(id) => {
                close();
                onChange(single ? [id] : [...value, id]);
              }}
            />
          )}
        </Popover>
      )}
    </div>
  );
};
