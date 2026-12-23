import { expect, test } from "bun:test";
import { groupRules, splitApplications } from "./autoStyleRules";

test("une liste tapée à la main perd ses vides et ses doublons", () => {
  expect(splitApplications(" keepass, ,1password\nkeepass")).toEqual([
    "keepass",
    "1password",
  ]);
});

test("les règles d'un même Style se rangent ensemble, sans ligne vide", () => {
  expect(
    groupRules([
      { application: "Outlook", style: "email" },
      { application: " Gmail ", style: "email" },
      { application: " ", style: "email" },
    ]),
  ).toEqual({ email: ["Outlook", "Gmail"] });
});
