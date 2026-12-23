import React from "react";

interface SliderProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  /** Ce que lit un lecteur d'écran à la place du nombre brut. */
  valueText?: string;
}

/** Le curseur seul : piste fine, bille blanche. */
export const Slider: React.FC<SliderProps> = ({
  label,
  value,
  onChange,
  min,
  max,
  step = 0.01,
  disabled = false,
  valueText,
}) => {
  const filled = ((value - min) / (max - min)) * 100;
  return (
    <input
      type="range"
      aria-label={label}
      aria-valuetext={valueText}
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(parseFloat(event.target.value))}
      className="h-1.5 w-[132px] cursor-pointer appearance-none rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"
      style={{
        background: `linear-gradient(to right, var(--color-accent) ${filled}%, var(--color-hairline-strong) ${filled}%)`,
      }}
    />
  );
};
