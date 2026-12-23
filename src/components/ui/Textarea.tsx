import React from "react";

interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  variant?: "default" | "compact";
}

export const Textarea: React.FC<TextareaProps> = ({
  className = "",
  variant = "default",
  ...props
}) => {
  // Même grammaire que Input : creux, filet de contour, rayon 14 px, focus
  // visible. Seule la hauteur minimale change entre les variantes.
  const baseClasses =
    "text-sm font-normal text-text leading-relaxed bg-inset border border-hairline rounded-control text-start resize-y " +
    "placeholder:text-text-secondary transition-colors duration-[120ms] hover:border-hairline-strong " +
    "focus:outline-2 focus:outline-offset-0 focus:outline-accent " +
    "disabled:opacity-40 disabled:cursor-not-allowed";

  const variantClasses = {
    default: "px-3 py-2 min-h-[100px]",
    compact: "px-2.5 py-1.5 min-h-[80px]",
  };

  return (
    <textarea
      className={`${baseClasses} ${variantClasses[variant]} ${className}`}
      {...props}
    />
  );
};
