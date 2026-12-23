import React, { useState } from "react";

import { Input } from "./Input";
import { MenuItem, MenuLabel } from "./Menu";

interface SearchOption {
  value: string;
  label: string;
  hint?: string;
  media?: React.ReactNode;
  /** Les options d'un même groupe se suivent, sous son nom. */
  group?: string;
}

interface SearchListProps {
  placeholder: string;
  emptyLabel: string;
  options: SearchOption[];
  /** Un choix tiré du texte saisi : une adresse collée, par exemple. */
  fromQuery?: (query: string) => SearchOption | null;
  selected: string;
  onSelect: (value: string) => void;
}

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** Une longue liste, dans une petite fenêtre : on tape, elle se réduit. */
export const SearchList: React.FC<SearchListProps> = ({
  placeholder,
  emptyLabel,
  options,
  fromQuery,
  selected,
  onSelect,
}) => {
  const [query, setQuery] = useState("");
  const matching = options.filter(({ label, hint }) =>
    plain(`${label} ${hint ?? ""}`).includes(plain(query)),
  );
  const typed = fromQuery?.(query);
  const found = typed ? [typed, ...matching] : matching;
  return (
    <>
      <Input
        data-autofocus
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          // Dans un formulaire, Entrée choisit : elle n'envoie rien.
          event.preventDefault();
          if (found[0]) onSelect(found[0].value);
        }}
        className="mb-1.5 w-full"
      />
      <div className="max-h-[264px] overflow-y-auto">
        {found.map((option, index) => (
          <React.Fragment key={option.value}>
            {option.group && option.group !== found[index - 1]?.group && (
              <MenuLabel>{option.group}</MenuLabel>
            )}
            <MenuItem
              media={option.media}
              title={option.label}
              hint={option.hint}
              selected={option.value === selected}
              onClick={() => onSelect(option.value)}
            />
          </React.Fragment>
        ))}
        {found.length === 0 && (
          <p className="px-2.5 py-3 text-sm text-text-secondary">
            {emptyLabel}
          </p>
        )}
      </div>
    </>
  );
};
