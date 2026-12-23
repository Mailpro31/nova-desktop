import { describe, expect, test } from "bun:test";
import { groupWords, saveWord } from "./wordList";

const vocabulary = {
  shared: [],
  personal: [
    {
      id: 1,
      term: "navier stokes",
      replacement: "Navier-Stokes",
      source: "personal",
    },
    {
      id: 2,
      term: "navié stoque",
      replacement: "Navier-Stokes",
      source: "learned",
    },
    { id: 3, term: "NACA", replacement: "NACA", source: "learned" },
  ],
  snippets: [
    { id: 9, trigger: "mon matricule, mon numéro étudiant", content: "2031" },
  ],
};

const recorder = () => {
  const calls: unknown[][] = [];
  const log =
    (name: string) =>
    async (...args: unknown[]) => {
      calls.push([name, ...args]);
      return { id: 0 };
    };
  return {
    calls,
    api: {
      addDictionaryEntry: log("add"),
      deleteDictionaryEntry: log("delete") as () => Promise<never>,
      addSnippet: log("addSnippet"),
      deleteSnippet: log("deleteSnippet") as () => Promise<never>,
    },
  };
};

describe("Mes mots", () => {
  test("les façons de dire un même texte tiennent sur une ligne", () => {
    const [navier, naca, matricule] = groupWords(vocabulary);
    expect(navier.ways).toEqual(["navier stokes", "navié stoque"]);
    expect(navier.learned).toBe(false);
    expect(naca.learned).toBe(true);
    expect(matricule.ways).toEqual(["mon matricule", "mon numéro étudiant"]);
  });

  test("ajouter une façon ne réécrit pas celles qui existent", async () => {
    const [navier] = groupWords(vocabulary);
    const { api, calls } = recorder();
    await saveWord(api, navier, {
      ...navier,
      ways: ["navier stokes", "navier"],
    });
    expect(calls).toEqual([
      ["add", "navier", "Navier-Stokes"],
      ["delete", 2],
    ]);
  });

  test("un raccourci garde son déclencheur quand seul le texte change", async () => {
    const snippet = groupWords(vocabulary)[2];
    const { api, calls } = recorder();
    await saveWord(api, snippet, { ...snippet, text: "2032" });
    expect(calls).toEqual([
      ["addSnippet", "mon matricule, mon numéro étudiant", "2032"],
    ]);
  });

  test("un raccourci renommé est ajouté avant que l'ancien parte", async () => {
    const snippet = groupWords(vocabulary)[2];
    const { api, calls } = recorder();
    await saveWord(api, snippet, { ...snippet, ways: ["mon matricule"] });
    expect(calls).toEqual([
      ["addSnippet", "mon matricule", "2031"],
      ["deleteSnippet", 9],
    ]);
  });

  test("supprimer une ligne retire toutes ses entrées", async () => {
    const [navier] = groupWords(vocabulary);
    const { api, calls } = recorder();
    await saveWord(api, navier, null);
    expect(calls).toEqual([
      ["delete", 1],
      ["delete", 2],
    ]);
  });
});
