import React from "react";

interface PageHeaderProps {
  title: string;
  description?: string;
  /** Actions alignées à droite du titre (bouton, sélecteur…). */
  actions?: React.ReactNode;
}

/**
 * En-tête de page unique à toute l'application.
 *
 * Chaque écran passe par ce composant, donc le titre, le sous-titre et les
 * actions occupent exactement la même position d'un écran à l'autre. C'est ce
 * qui donne la stabilité verticale demandée par la planche de fondation :
 * l'œil n'a jamais à retrouver le titre en changeant de destination.
 *
 * Échelle : titre de page 32 px / 640, sous-titre 15,5 px sur le texte
 * secondaire. Les deux valeurs viennent de la planche.
 */
export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  description,
  actions,
}) => (
  <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 mb-[24px]">
    <div className="min-w-0 flex-[1_1_220px]">
      <h1 className="text-[32px] font-[640] leading-[1.15] tracking-[-0.03em] text-text">
        {/* Le titre se pose mot après mot, puis le sous-titre. `bdi` : un titre
            en lettres latines garde son ordre dans une interface arabe. */}
        <bdi>
          {title.split(/(\s+)/).map((word, index) => (
            <span
              key={index}
              className="nova-rise inline-block whitespace-pre"
              style={{ "--i": index } as React.CSSProperties}
            >
              {word}
            </span>
          ))}
        </bdi>
      </h1>
      {description && (
        <p
          className="nova-rise mt-1.5 text-[15.5px] leading-relaxed text-text-secondary"
          style={{ "--i": 4 } as React.CSSProperties}
        >
          {description}
        </p>
      )}
    </div>
    {actions && (
      <div className="shrink-0 flex items-center gap-2">{actions}</div>
    )}
  </header>
);

export default PageHeader;
