import React from "react";

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  variant?: "default" | "compact";
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className = "", variant = "default", disabled, ...props }, ref) => {
    // Planche de fondation : creux + filet de contour, rayon 14 px, hauteur de
    // contrôle fixe. Le texte d'un champ est du corps, pas du gras.
    const baseClasses =
      "text-sm font-normal text-text bg-inset border border-hairline rounded-control text-start text-ellipsis " +
      "placeholder:text-text-secondary transition-colors duration-[120ms]";

    const interactiveClasses = disabled
      ? "opacity-40 cursor-not-allowed"
      : "hover:border-hairline-strong focus:outline-2 focus:outline-offset-0 focus:outline-accent";

    const variantClasses = {
      default: "h-[var(--control-h)] px-3",
      compact: "h-[var(--control-h-sm)] px-2.5",
    } as const;

    return (
      <input
        ref={ref}
        className={`${baseClasses} ${variantClasses[variant]} ${interactiveClasses} ${className}`}
        disabled={disabled}
        {...props}
      />
    );
  },
);
Input.displayName = "Input";
