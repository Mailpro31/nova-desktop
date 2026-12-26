import React from "react";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?:
    | "primary"
    | "primary-soft"
    | "secondary"
    | "danger"
    | "danger-ghost"
    | "ghost";
  size?: "sm" | "md" | "lg";
}

export const Button: React.FC<ButtonProps> = ({
  children,
  className = "",
  variant = "primary",
  size = "md",
  ...props
}) => {
  // Pilule de verre ; l'appui enfonce le bouton, le ressort le relâche.
  const baseClasses =
    "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap font-[610] rounded-full cursor-pointer " +
    "nova-press nova-icons " +
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent " +
    "disabled:pointer-events-none disabled:opacity-40 disabled:cursor-not-allowed";

  // Un seul accent d'action : le bleu Nova. Les autres variantes s'appuient sur
  // les surfaces et les filets, jamais sur une couleur propre.
  const variantClasses = {
    primary:
      "nova-swell nova-sheen text-on-accent bg-accent shadow-[inset_0_1px_0_rgba(255,255,255,.45),0_10px_20px_-10px_var(--color-accent)] hover:bg-accent-hover",
    "primary-soft": "text-accent bg-accent/10 hover:bg-accent/18",
    secondary:
      "nova-swell text-text bg-inset shadow-[inset_0_0_0_1px_var(--color-edge),0_6px_14px_-9px_var(--color-shade)] hover:bg-hover",
    danger:
      "nova-swell nova-sheen text-on-accent bg-danger hover:bg-danger/85 focus-visible:outline-danger",
    "danger-ghost":
      "text-danger hover:bg-danger/10 active:bg-danger/15 focus-visible:outline-danger",
    ghost: "text-current hover:bg-hover",
  };

  const sizeClasses = {
    sm: "h-[var(--control-h-sm)] px-3.5 text-[13px]",
    md: "h-[var(--control-h)] px-[18px] text-sm",
    lg: "h-[var(--control-h-lg)] px-[22px] text-[15px]",
  };

  return (
    <button
      className={`${baseClasses} ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
};
