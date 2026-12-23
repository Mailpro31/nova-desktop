import { expect, test } from "bun:test";
import { groupRules } from "./autoStyleRules";

test("les règles d'un même Style se rangent ensemble, sans ligne vide", () => {
  expect(
    groupRules([
      { application: "Outlook", style: "email" },
      { application: " Gmail ", style: "email" },
      { application: " ", style: "email" },
    ]),
  ).toEqual({ email: ["Outlook", "Gmail"] });
});
