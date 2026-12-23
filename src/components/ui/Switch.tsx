import React from "react";

interface SwitchProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

/** L'interrupteur seul. La bille s'étire sous le doigt, puis se pose. */
export const Switch: React.FC<SwitchProps> = ({
  label,
  checked,
  onChange,
  disabled = false,
}) => (
  <label
    className={`flex shrink-0 items-center ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
  >
    <input
      type="checkbox"
      aria-label={label}
      className="peer sr-only"
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
    />
    <span className="relative block h-[27px] w-[44px] rounded-full bg-mid-gray/45 transition-colors duration-200 peer-checked:bg-accent peer-disabled:opacity-40 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent after:absolute after:start-[3px] after:top-[3px] after:h-[21px] after:w-[21px] after:rounded-full after:bg-white after:shadow-raised after:transition-transform after:duration-[400ms] after:ease-spring after:content-[''] active:after:scale-x-[1.2] peer-checked:after:translate-x-[17px] rtl:peer-checked:after:-translate-x-[17px]" />
  </label>
);
