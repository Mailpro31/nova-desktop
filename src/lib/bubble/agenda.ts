/**
 * La date d'un passage (« à rendre vendredi 15 janvier à 14 h »), lue en local
 * et sans IA, pour que l'agenda s'ouvre au bon jour et à la bonne heure.
 *
 * Une date douteuse n'est pas devinée : l'agenda s'ouvre alors sans date.
 */
export interface AgendaSlot {
  start: Date;
  end: Date;
  allDay: boolean;
}

const WEEKDAYS = "dimanche|lundi|mardi|mercredi|jeudi|vendredi|samedi".split(
  "|",
);
const MONTHS =
  "janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre".split(
    "|",
  );
const plain = (word: string) =>
  word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const word = (pattern: string) =>
  new RegExp(`(?<![\\p{L}\\d/])(?:${pattern})(?![\\p{L}\\d/])`, "iu");
const LONG_DATE = word(
  `(\\d{1,2})(?:er)?\\s+(${MONTHS.join("|")}|fevrier|aout|decembre)(?:\\s+(\\d{4}))?`,
);
const SHORT_DATE = word("(?:le|du|au)\\s+(\\d{1,2})/(\\d{1,2})");
const FULL_DATE = word("(\\d{1,2})/(\\d{1,2})/(\\d{4}|\\d{2})");
const RELATIVE = word(`(après-demain|demain|${WEEKDAYS.join("|")})`);
/** Un jour passé ou lointain que le seul nom du jour ne donne pas. */
const VAGUE = word(
  `(?:${WEEKDAYS.join("|")})\\s+(?:derniers?|passés?|en\\s+(?:huit|quinze))`,
);
const TIME = "(\\d{1,2})\\s*(?:h|:(?=\\d{2}))\\s*(\\d{2})?|(midi)";
const TIMES = word(`(?:${TIME})(?:\\s*(?:à|-|–)\\s*(?:${TIME}))?`);

/** Un passé récent est une vraie date passée ; au-delà, c'est l'an prochain. */
const RECENT_PAST_DAYS = 90;

function day(now: Date, d: number, m: number, year?: number): Date | undefined {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const make = (y: number) => {
    const date = new Date(y, m - 1, d);
    return date.getMonth() === m - 1 && date.getDate() === d ? date : undefined;
  };
  if (year !== undefined) return make(year < 100 ? 2000 + year : year);
  const date = make(now.getFullYear());
  if (!date || date >= today) return date;
  const age = (today.getTime() - date.getTime()) / 86_400_000;
  return age <= RECENT_PAST_DAYS ? undefined : make(now.getFullYear() + 1);
}

function findDay(text: string, now: Date): Date | undefined {
  let found = LONG_DATE.exec(text);
  if (found) {
    const month = MONTHS.map(plain).indexOf(plain(found[2])) + 1;
    return day(now, +found[1], month, found[3] ? +found[3] : undefined);
  }
  found = FULL_DATE.exec(text);
  if (found) return day(now, +found[1], +found[2], +found[3]);
  found = SHORT_DATE.exec(text);
  if (found) return day(now, +found[1], +found[2]);
  found = RELATIVE.exec(text);
  if (!found || VAGUE.test(text)) return undefined;
  const name = found[1].toLowerCase();
  const ahead =
    name === "demain"
      ? 1
      : name === "après-demain"
        ? 2
        : (WEEKDAYS.indexOf(name) - now.getDay() + 7) % 7 || 7;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead);
}

function at(date: Date, hour?: string, minute?: string, noon?: string) {
  const [h, m] = noon ? [12, 0] : [Number(hour), Number(minute ?? 0)];
  if (!(h <= 23 && m <= 59)) return undefined;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m);
}

export function agendaSlot(text: string, now: Date): AgendaSlot | undefined {
  const date = findDay(text, now);
  if (!date) return undefined;
  const times = TIMES.exec(text);
  const start = times && at(date, times[1], times[2], times[3]);
  if (!start) {
    const next = new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate() + 1,
    );
    return { start: date, end: next, allDay: true };
  }
  const end =
    times[4] || times[6] ? at(date, times[4], times[5], times[6]) : undefined;
  return {
    start,
    end: end && end > start ? end : new Date(start.getTime() + 3_600_000),
    allDay: false,
  };
}

/** Au-delà, le passage ne tient pas dans l'adresse : titre et date seulement, jamais un texte coupé. */
const MAX_DETAILS = 1000;

const pad = (n: number) => String(n).padStart(2, "0");
/** Heure locale sans fuseau : chaque agenda la lit dans celui de l'élève. */
function local(date: Date, allDay: boolean): string {
  const ymd = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return allDay
    ? ymd
    : `${ymd}T${pad(date.getHours())}:${pad(date.getMinutes())}:00`;
}

/** Ce que l'adresse de l'agenda reçoit en plus du titre : la date et le passage. */
export function agendaParams(id: string, text: string, now: Date): string {
  const slot = agendaSlot(text, now);
  const params = new URLSearchParams();
  if (id === "google-calendar") {
    if (slot) {
      const compact = (date: Date) =>
        local(date, slot.allDay).replace(/[-:]/g, "");
      params.set("dates", `${compact(slot.start)}/${compact(slot.end)}`);
    }
    if (text.length <= MAX_DETAILS) params.set("details", text);
  } else {
    if (slot) {
      params.set("startdt", local(slot.start, slot.allDay));
      params.set("enddt", local(slot.end, slot.allDay));
      if (slot.allDay) params.set("allday", "true");
    }
    if (text.length <= MAX_DETAILS) params.set("body", text);
  }
  // Outlook affiche les « + » tels quels : une espace s'écrit %20.
  return `&${params.toString().replace(/\+/g, "%20")}`;
}
