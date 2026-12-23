/** Les façons de dire un snippet, comme le serveur les lit. */
export const snippetWays = (trigger: string): string[] => {
  const ways: string[] = [];
  // Une virgule ne sépare que des phrases d'au moins deux mots :
  // « Cordialement, Sasha Martin » reste une seule façon de le dire.
  const commaWays = (part: string): string[] => {
    const pieces = part.split(",");
    const phrases = pieces.every((piece) => {
      const words = piece.trim().split(/\s+/).filter(Boolean).length;
      return words === 0 || words >= 2;
    });
    return pieces.length > 1 && phrases ? pieces : [part];
  };
  for (const way of trigger
    .split("|")
    .flatMap(commaWays)
    .map((part) => part.trim())) {
    if (way && !ways.some((known) => known.toLowerCase() === way.toLowerCase()))
      ways.push(way);
  }
  return ways;
};

/** La longueur qu'un snippet peut avoir sur le serveur (`/api/snippets`). */
export const SNIPPET_MAX_LENGTH = 4000;

/** Un fichier qu'on lit comme du texte : son type, ou son extension. */
export const isTextFile = (name: string, type: string): boolean =>
  type.startsWith("text/") ||
  /\.(txt|md|markdown|csv|tsv|html?|json|tex|rtf)$/i.test(name);

/** La taille d'image que le poste accepte (`snippet_images.rs`). */
export const SNIPPET_IMAGE_MAX_MB = 5;

/** L'extension d'une image qu'un snippet peut coller, ou `null`. */
export const imageExtension = (name: string, type: string): string | null => {
  const byType: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
  };
  if (byType[type]) return byType[type];
  const ext = /\.(png|jpe?g|gif|webp)$/i.exec(name)?.[1].toLowerCase();
  return ext === "jpeg" ? "jpg" : (ext ?? null);
};

/** Le texte d'un snippet tel qu'on le lit dans la liste : une image y est 🖼. */
export const snippetPreview = (content: string): string =>
  content.replace(/\{\{image:[a-f0-9]+\.[a-z]+\}\}/g, "🖼");

export const toBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};
