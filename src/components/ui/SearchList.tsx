import React, { useState } from "react";

import { Input } from "./Input";
import { MenuItem } from "./Menu";

interface SearchListProps {
  placeholder: string;
  emptyLabel: string;
  options: Array<{ value: string; label: string; hint?: string }>;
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
  selected,
  onSelect,
}) => {
  const [query, setQuery] = useState("");
  const found = options.filter(({ label, hint }) =>
    plain(`${label} ${hint ?? ""}`).includes(plain(query)),
  );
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
          if (event.key === "Enter" && found[0]) onSelect(found[0].value);
        }}
        className="mb-1.5 w-full"
      />
      <div className="max-h-[264px] overflow-y-auto">
        {found.map((option) => (
          <MenuItem
            key={option.value}
            title={option.label}
            hint={option.hint}
            selected={option.value === selected}
            onClick={() => onSelect(option.value)}
          />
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
