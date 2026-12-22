import { describe, expect, test } from "bun:test";

import { agendaParams, agendaSlot } from "./agenda";
import { connectionById, launchFor } from "./connections";

// Mardi 22 décembre 2026, 18 h.
const NOW = new Date(2026, 11, 22, 18, 0);
const read = (text: string) => {
  const slot = agendaSlot(text, NOW);
  if (!slot) return undefined;
  const show = (d: Date) =>
    `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()} ${d.getHours()}:${d.getMinutes()}`;
  return slot.allDay
    ? show(slot.start).split(" ")[0]
    : `${show(slot.start)} > ${show(slot.end)}`;
};

describe("la date d'un passage", () => {
  test.each([
    ["Le TP est à rendre le 15 janvier.", "15/1/2027"],
    ["À rendre le 1er février 2027", "1/2/2027"],
    ["Partiel le 12/01/27", "12/1/2027"],
    ["Rendu pour le 30/12", "30/12/2026"],
    ["Contrôle de maths demain", "23/12/2026"],
    ["Oral après-demain", "24/12/2026"],
    ["Rendez-vous vendredi", "25/12/2026"],
    // Le jour même : le suivant, pas aujourd'hui.
    ["Rendez-vous mardi", "29/12/2026"],
    // Le quantième l'emporte sur le nom du jour.
    ["Oral vendredi 15 janvier", "15/1/2027"],
    ["Partiel le 11 janvier à 10h30", "11/1/2027 10:30 > 11/1/2027 11:30"],
    ["Cours demain de 8 h 30 à 10 h", "23/12/2026 8:30 > 23/12/2026 10:0"],
    ["Cours demain 14:00 - 16:00", "23/12/2026 14:0 > 23/12/2026 16:0"],
    ["À rendre le 15 janvier avant midi", "15/1/2027 12:0 > 15/1/2027 13:0"],
  ])("%s", (text, expected) => {
    expect(read(text)).toBe(expected);
  });

  test.each([
    "La portance dépend de la vitesse.",
    "Le cours de lundi dernier portait sur Bernoulli.",
    "Le cours de lundi en huit",
    "Le TP du 12/11 a été corrigé.", // passé depuis peu : pas l'an prochain
    "À rendre le 31 février",
    "La moitié, soit 1/2, du fluide",
  ])("aucune date inventée : %s", (text) => {
    expect(read(text)).toBeUndefined();
  });

  test("Outlook et Google reçoivent le jour, l'heure et le passage", () => {
    const text = "Partiel de fluides & RDM le 11 janvier à 10h30";
    const outlook = new URL(
      launchFor(
        connectionById("outlook-calendar")!,
        text,
        "",
        "fr",
        false,
        NOW,
      ).url,
    ).searchParams;
    expect(outlook.get("subject")).toBe(text);
    expect(outlook.get("startdt")).toBe("2027-01-11T10:30:00");
    expect(outlook.get("enddt")).toBe("2027-01-11T11:30:00");
    expect(outlook.get("body")).toBe(text);
    const google = new URL(
      launchFor(
        connectionById("google-calendar")!,
        text,
        "",
        "fr",
        false,
        NOW,
      ).url,
    ).searchParams;
    expect(google.get("dates")).toBe("20270111T103000/20270111T113000");
    expect(google.get("details")).toBe(text);
  });

  test("un passage trop long garde sa date, sans texte coupé", () => {
    const params = agendaParams(
      "google-calendar",
      `${"mot ".repeat(300)} à rendre demain`,
      NOW,
    );
    expect(params).toContain("dates=20261223");
    expect(params).not.toContain("details");
  });

  test("une journée entière finit le lendemain, sans « + » dans l'adresse", () => {
    const params = agendaParams("outlook-calendar", "TP demain", NOW);
    expect(params).toBe(
      "&startdt=2026-12-23&enddt=2026-12-24&allday=true&body=TP%20demain",
    );
    expect(agendaParams("google-calendar", "TP demain", NOW)).toContain(
      "20261223%2F20261224",
    );
  });
});
