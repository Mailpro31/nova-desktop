import { expect, test } from "bun:test";

import { nameOfApp, siteOf } from "./appChoices";

test("une adresse collée ne garde que le site", () => {
  expect(siteOf("https://www.Example.fr/cours?id=3#a")).toBe(
    "https://example.fr",
  );
  expect(siteOf(" moodle.ecole.fr:8080/x ")).toBe("https://moodle.ecole.fr");
  expect(siteOf("https://moi:secret@site.fr/")).toBe("https://site.fr");
});

test("un nom d'application n'est pas une adresse", () => {
  for (const text of ["word", "winword.exe", "", "file:///c:/a.pdf", "a..b"])
    expect(siteOf(text)).toBeNull();
});

test("un repère se lit comme un nom", () => {
  const word = { id: "winword.exe", name: "Word", icon: null, open: true };
  expect(nameOfApp("WINWORD.EXE", [word])).toBe("Word");
  expect(nameOfApp("https://mail.google.com", [])).toBe("Gmail");
  expect(nameOfApp("https://ecole.fr", [])).toBe("ecole.fr");
  expect(nameOfApp("banque", [])).toBe("banque");
});
