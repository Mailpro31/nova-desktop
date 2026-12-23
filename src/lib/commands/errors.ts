import type { CommandError } from "@/bindings";

/**
 * Message d'erreur affichable : un titre court qui nomme la situation, une
 * phrase qui dit quoi faire.
 *
 * Aucun jargon technique n'en sort. Les variantes `Clipboard` et `Input`
 * portent un détail système — volontairement ignoré : il ne dit rien
 * d'actionnable, et pourrait contenir un chemin de fichier.
 */
export interface CommandMessage {
  titleKey: string;
  bodyKey: string;
}

/**
 * Erreurs produites côté interface, sans équivalent Rust.
 *
 * `offline` précède toute tentative — le moteur de commande est le serveur de
 * l'établissement, et rien de local ne le remplace. `emptyResult` couvre une
 * réponse serveur vide, qui n'est pas un aperçu.
 */
export type ClientCommandError =
  | "offline"
  | "failed"
  | "emptyResult"
  | "refused"
  | "refusedFormula"
  | "notUnderstood"
  | "tooLong"
  | "paused"
  | "budgetPaused";

const CLIENT_MESSAGES: Record<ClientCommandError, CommandMessage> = {
  offline: {
    titleKey: "novaCommands.error.offlineTitle",
    bodyKey: "novaCommands.error.offline",
  },
  failed: {
    titleKey: "novaCommands.error.failedTitle",
    bodyKey: "novaCommands.error.failed",
  },
  emptyResult: {
    titleKey: "novaCommands.error.emptyResultTitle",
    bodyKey: "novaCommands.error.emptyResult",
  },
  refused: {
    titleKey: "novaCommands.error.refusedTitle",
    bodyKey: "novaCommands.error.refused",
  },
  refusedFormula: {
    titleKey: "novaCommands.error.refusedFormulaTitle",
    bodyKey: "novaCommands.error.refusedFormula",
  },
  notUnderstood: {
    titleKey: "novaCommands.error.notUnderstoodTitle",
    bodyKey: "novaCommands.error.notUnderstood",
  },
  tooLong: {
    titleKey: "novaCommands.error.tooLongTitle",
    bodyKey: "novaCommands.error.tooLong",
  },
  paused: {
    titleKey: "novaCommands.error.pausedTitle",
    bodyKey: "novaCommands.error.paused",
  },
  budgetPaused: {
    titleKey: "novaCommands.error.pausedTitle",
    bodyKey: "novaCommands.error.budgetPaused",
  },
};

/**
 * Le message d'une commande que le serveur n'a pas rendue. La licence de
 * l'école échue (`LICENCE_EXPIRED`, nova-server#173) met la bulle et les
 * commandes en pause : ce n'est ni une panne ni un refus. L'enveloppe d'IA
 * du mois épuisée (`AI_ENVELOPE_EMPTY`) aussi, jusqu'au mois suivant.
 */
export function serverFailure(error: unknown): ClientCommandError {
  const text = errorText(error);
  if (text.includes("LICENCE_EXPIRED")) return "paused";
  if (text.includes("AI_ENVELOPE_EMPTY")) return "budgetPaused";
  return isCommandRefusal(error) ? refusalMessage(error) : "failed";
}

/**
 * Le serveur a écarté le résultat : il changeait un nombre, une date, la
 * langue ou le sens du texte (`COMMAND_REFUSED`, nova-server#92). Ce n'est
 * pas une panne, et l'élève doit le savoir.
 */
export function isCommandRefusal(error: unknown): boolean {
  return errorText(error).includes("COMMAND_REFUSED");
}

/**
 * Le message à montrer pour un résultat écarté. Une formule déformée a le
 * sien : sur le RTX (06/10), le petit modèle n'a jamais recopié « rho fois V
 * fois L divisé par mu », même quand la consigne citait la phrase. L'élève
 * doit savoir que c'est la formule, et où la retrouver.
 *
 * Un nombre, une date, une unité ou une personne changés : c'est dit. Tous les
 * autres motifs (réponse vide, bavarde, dans une autre langue…) veulent dire
 * que Nova n'a pas su quoi faire du texte, le cas d'une suite de lettres.
 */
export function refusalMessage(error: unknown): ClientCommandError {
  const reason = /"reason"\s*:\s*"([a-z]+)-/u.exec(errorText(error))?.[1];
  if (reason === "formula") return "refusedFormula";
  return ["number", "date", "unit", "exam", "person", "negation"].includes(
    reason ?? "",
  )
    ? "refused"
    : "notUnderstood";
}

function errorText(error: unknown): string {
  return error instanceof Error
    ? error.message
    : typeof error === "string"
      ? error
      : "";
}

export function clientCommandMessage(
  error: ClientCommandError,
): CommandMessage {
  return CLIENT_MESSAGES[error];
}

/**
 * Message pour une erreur du moteur natif.
 *
 * Le `switch` est exhaustif : ajouter une variante côté Rust cassera la
 * compilation ici plutôt que de tomber dans un message générique.
 */
export function commandMessage(error: CommandError): CommandMessage {
  switch (error.kind) {
    case "Busy":
      return {
        titleKey: "novaCommands.error.busyTitle",
        bodyKey: "novaCommands.error.busy",
      };
    case "NonTextClipboard":
      return {
        titleKey: "novaCommands.error.nonTextClipboardTitle",
        bodyKey: "novaCommands.error.nonTextClipboard",
      };
    case "NoSelection":
      return {
        titleKey: "novaCommands.error.noSelectionTitle",
        bodyKey: "novaCommands.error.noSelection",
      };
    case "Unsupported":
      return {
        titleKey: "novaCommands.error.unsupportedTitle",
        bodyKey: "novaCommands.error.unsupported",
      };
    case "TargetChanged":
      return {
        titleKey: "novaCommands.error.targetChangedTitle",
        bodyKey: "novaCommands.error.targetChanged",
      };
    case "Clipboard":
    case "Input":
      return CLIENT_MESSAGES.failed;
  }
}

/**
 * Une erreur de remplacement laisse-t-elle le texte de l'utilisateur intact ?
 *
 * Toutes le font aujourd'hui — le moteur refuse avant d'écrire — sauf une
 * panne de frappe, qui survient après. La distinction est explicite pour que
 * l'aperçu propose « Copier » en repli plutôt que de laisser croire à une
 * modification partielle.
 */
export function leavesDocumentUntouched(error: CommandError): boolean {
  switch (error.kind) {
    case "Busy":
    case "NonTextClipboard":
    case "NoSelection":
    case "Unsupported":
    case "TargetChanged":
    case "Clipboard":
      return true;
    case "Input":
      return false;
  }
}
