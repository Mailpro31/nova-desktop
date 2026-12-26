import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { Check, ChevronRight, type IconType } from "@/components/icons/iconsax";

/* Les briques de toutes les pages : une carte de verre, des lignes, et la
   petite fenêtre qui s'ouvre sous une ligne. */

export const Card: React.FC<{
  className?: string;
  children: React.ReactNode;
}> = ({ className = "", children }) => (
  <div
    className={`nova-rows nova-glass rounded-card px-[18px] py-0.5 ${className}`}
  >
    {children}
  </div>
);

export const SectionLabel: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => (
  <h2 className="mb-2 ms-1 mt-5 text-[15px] font-[640] text-text">
    {children}
  </h2>
);

type TriggerProps = Record<string, unknown> & { style: React.CSSProperties };

interface PopoverProps {
  label: string;
  width?: number;
  /** Alignée sur le début du bouton : il n'est pas à droite de la page. */
  fromStart?: boolean;
  trigger: (props: TriggerProps) => React.ReactNode;
  children: (close: () => void) => React.ReactNode;
  onOpen?: () => void;
}

/**
 * Petite fenêtre de verre. Le navigateur fait le travail : l'attribut
 * `popover` donne Échap, le clic au-dehors et le retour du focus ; l'ancrage
 * CSS la place sous la ligne, ou au-dessus s'il n'y a pas la place.
 */
export const Popover: React.FC<PopoverProps> = ({
  label,
  width = 330,
  fromStart,
  trigger,
  children,
  onOpen,
}) => {
  const id = useId();
  const anchor = `--pop${id.replace(/\W/g, "")}`;
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const before = (event: Event) => {
      if ((event as ToggleEvent).newState !== "open") return;
      onOpenRef.current?.();
      // Le contenu doit exister avant la mise en place, sinon elle est fausse.
      flushSync(() => setOpen(true));
    };
    const after = (event: Event) => {
      if ((event as ToggleEvent).newState === "closed") {
        setOpen(false);
        return;
      }
      element
        .querySelector<HTMLElement>(
          "[data-autofocus],[aria-pressed='true'],button:not(:disabled),input",
        )
        ?.focus();
    };
    element.addEventListener("beforetoggle", before);
    element.addEventListener("toggle", after);
    return () => {
      element.removeEventListener("beforetoggle", before);
      element.removeEventListener("toggle", after);
    };
  }, []);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Échap ferme cette fenêtre, pas le dialogue qui la contient.
    if (event.key === "Escape") event.stopPropagation();
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if ((event.target as HTMLElement).matches("input[type=range],textarea"))
      return;
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(
        "button:not(:disabled),input:not(:disabled)",
      ),
    );
    if (items.length === 0) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    items[(index + step + items.length) % items.length].focus();
  };

  return (
    <>
      {trigger({
        type: "button",
        popovertarget: id,
        "aria-haspopup": "dialog",
        "aria-expanded": open,
        style: { anchorName: anchor } as React.CSSProperties,
      })}
      <div
        ref={ref}
        id={id}
        role="dialog"
        aria-label={label}
        onKeyDown={handleKeyDown}
        className="nova-menu nova-pop rounded-card p-2 text-text"
        style={
          {
            positionAnchor: anchor,
            width,
            ...(fromStart && {
              positionArea: "block-end span-inline-end",
              transformOrigin: "26px 0",
            }),
          } as React.CSSProperties
        }
        {...{ popover: "auto" }}
      >
        {open && children(() => ref.current?.hidePopover())}
      </div>
    </>
  );
};

export const MenuLabel: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => (
  <p className="px-2.5 pb-1 pt-1.5 text-[13px] font-[640] text-text-secondary">
    {children}
  </p>
);

export const MenuSeparator: React.FC = () => (
  <hr className="mx-2 my-1.5 border-hairline" />
);

interface MenuItemProps {
  icon?: IconType;
  media?: React.ReactNode;
  title: React.ReactNode;
  hint?: React.ReactNode;
  end?: React.ReactNode;
  selected?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export const MenuItem: React.FC<MenuItemProps> = ({
  icon: Icon,
  media,
  title,
  hint,
  end,
  selected,
  danger,
  disabled,
  onClick,
}) => (
  <button
    type="button"
    aria-pressed={selected}
    disabled={disabled}
    onClick={onClick}
    className={`nova-icons flex min-h-[42px] w-full cursor-pointer items-center gap-2.5 rounded-[13px] px-2.5 py-1.5 text-start text-sm font-[560] transition-colors duration-[120ms] hover:bg-hover disabled:pointer-events-none disabled:opacity-40 ${
      selected ? "bg-hover" : ""
    } ${danger ? "text-danger" : "text-text"}`}
  >
    {media}
    {Icon && <Icon size={19} aria-hidden="true" className="shrink-0" />}
    <span className="min-w-0 flex-1">
      <span className="block break-words">{title}</span>
      {hint && (
        <span className="block text-[12.5px] font-normal leading-snug text-text-secondary">
          {hint}
        </span>
      )}
    </span>
    {end}
    {selected && (
      <Check
        size={18}
        aria-hidden="true"
        className="nova-pop-in shrink-0 text-accent"
      />
    )}
  </button>
);

/** Une ligne d'une petite fenêtre : un nom, et son réglage à droite. */
export const MenuField: React.FC<{
  title: string;
  children: React.ReactNode;
}> = ({ title, children }) => (
  <div className="flex min-h-[44px] items-center justify-between gap-3 px-2.5 py-1 text-sm font-[560] text-text">
    <span className="min-w-0">{title}</span>
    <span className="flex shrink-0 items-center">{children}</span>
  </div>
);

interface RowProps {
  icon?: IconType;
  media?: React.ReactNode;
  title: React.ReactNode;
  hint?: React.ReactNode;
  value?: React.ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  /** Un réglage posé à droite : la ligne n'est alors plus un bouton. */
  children?: React.ReactNode;
  buttonProps?: TriggerProps;
}

export const Row: React.FC<RowProps> = ({
  icon: Icon,
  media,
  title,
  hint,
  value,
  danger,
  disabled,
  onClick,
  children,
  buttonProps,
}) => {
  const body = (
    <>
      {media}
      {Icon && <Icon size={20} aria-hidden="true" className="shrink-0" />}
      {/* Fenêtre étroite ou très grand texte : la valeur passe sous le titre. */}
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3">
        <span className="min-w-0 flex-[1_1_160px] py-2">
          <span className="block">{title}</span>
          {hint && (
            <span className="mt-0.5 block text-[13px] leading-snug text-text-secondary">
              {hint}
            </span>
          )}
        </span>
        {value != null && (
          <span className="max-w-[max(55%,180px)] truncate py-1 text-end text-text-secondary">
            {value}
          </span>
        )}
        {children}
      </span>
    </>
  );
  const layout = `relative isolate flex min-h-[52px] w-full items-center gap-3 text-start text-[15px] ${
    danger ? "text-danger" : "text-text"
  }`;
  if (!onClick && !buttonProps) return <div className={layout}>{body}</div>;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      {...buttonProps}
      className={`${layout} group/row nova-icons cursor-pointer before:absolute before:-inset-x-2.5 before:inset-y-1 before:-z-10 before:rounded-[13px] before:bg-hover before:opacity-0 before:transition-opacity before:duration-[120ms] hover:before:opacity-100 aria-expanded:before:opacity-100 focus-visible:outline-none focus-visible:before:opacity-100 focus-visible:before:outline-2 focus-visible:before:outline-accent disabled:pointer-events-none disabled:opacity-50`}
    >
      {body}
      <ChevronRight
        size={17}
        aria-hidden="true"
        className="shrink-0 text-text-secondary motion-safe:group-hover/row:translate-x-[3px] rtl:rotate-180 rtl:motion-safe:group-hover/row:-translate-x-[3px]"
      />
    </button>
  );
};

/** Une ligne qui ouvre une petite fenêtre juste en dessous. */
export const MenuRow: React.FC<
  Omit<RowProps, "onClick" | "children" | "buttonProps" | "title"> & {
    title: string;
    width?: number;
    onOpen?: () => void;
    children: (close: () => void) => React.ReactNode;
  }
> = ({ width, onOpen, children, ...row }) => (
  <Popover
    label={row.title}
    width={width}
    onOpen={onOpen}
    trigger={(props) => <Row {...row} buttonProps={props} />}
  >
    {children}
  </Popover>
);

/** Un geste discret : une icône, son nom pour le lecteur d'écran. */
export const IconButton: React.FC<
  Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
    icon: IconType;
    label: string;
    active?: boolean;
    danger?: boolean;
  }
> = ({ icon: Icon, label, active, danger, className = "", ...props }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    {...props}
    className={`nova-press nova-icons flex h-[34px] w-[34px] shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent aria-expanded:bg-hover disabled:pointer-events-none disabled:opacity-40 ${
      active ? "text-accent" : "text-text-secondary"
    } ${danger ? "hover:text-danger" : "hover:text-text"} ${className}`}
  >
    <Icon size={18} aria-hidden="true" />
  </button>
);

/** Un champ et son nom au-dessus. */
export const Field: React.FC<{
  label: string;
  children: React.ReactNode;
}> = ({ label, children }) => (
  <label className="flex flex-col gap-1.5 text-[13px] font-[610] text-text">
    {label}
    {children}
  </label>
);

interface SegmentProps<T extends string> {
  label: string;
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}

/** Choix court : une pastille glisse sous le mot choisi. */
export function Segment<T extends string>({
  label,
  options,
  value,
  onChange,
}: SegmentProps<T>) {
  const name = useId();
  const group = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const element = group.current;
    if (!element) return;
    const place = () => {
      const chosen = element.querySelector<HTMLElement>("[data-chosen=true]");
      setPill(chosen && { x: chosen.offsetLeft, width: chosen.offsetWidth });
    };
    place();
    // La taille du texte se règle : la pastille suit.
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, [value, options.length]);

  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
      className="relative inline-flex w-fit max-w-full rounded-full bg-hairline p-[3px]"
    >
      {pill && (
        <span
          aria-hidden="true"
          className="absolute inset-y-[3px] left-0 rounded-full bg-inset shadow-[inset_0_0_0_1px_var(--color-edge),0_3px_8px_-3px_var(--color-shade)] transition-transform duration-[420ms] ease-spring"
          style={{ width: pill.width, transform: `translateX(${pill.x}px)` }}
        />
      )}
      {options.map((option) => (
        <label
          key={option.value}
          data-chosen={option.value === value}
          className="relative cursor-pointer whitespace-nowrap rounded-full px-3 py-1 text-[13px] font-[610] text-text has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent"
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
            className="absolute inset-0 cursor-pointer opacity-0"
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}

/** Nom d'un Style, sur sa couleur : texte foncé dans les deux thèmes. */
export const StyleTag: React.FC<{
  color: string;
  children: React.ReactNode;
}> = ({ color, children }) => (
  <span
    className="inline-block max-w-full truncate rounded-[8px] px-2 py-0.5 text-[13px] font-[600] leading-[1.35] text-[#0e1628]"
    style={{ background: color }}
  >
    {children}
  </span>
);

/** Texte qui se pose mot par mot, du flou au net. */
export const SharpText: React.FC<{ text: string }> = ({ text }) => (
  <span key={text}>
    {text.split(/(\s+)/).map((word, index) => (
      <span
        key={index}
        className="nova-sharpen"
        style={{ "--i": Math.min(index, 24) } as React.CSSProperties}
      >
        {word}
      </span>
    ))}
  </span>
);
