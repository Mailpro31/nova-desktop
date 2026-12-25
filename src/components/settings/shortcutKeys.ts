const MODIFIERS = [
  "ctrl",
  "control",
  "shift",
  "alt",
  "option",
  "meta",
  "command",
  "cmd",
  "super",
  "win",
  "windows",
];

// Seules, ces touches servent à se déplacer dans la fenêtre et à la fermer.
const RESERVED = ["esc", "escape", "tab", "enter", "return", "space"];
// Alt+Tab sert à quitter la fenêtre. Windows distingue les côtés : « alt_left ».
const SWITCH_WINDOW = /\balt.*\+tab$/;

export const isReservedKey = (key: string) =>
  RESERVED.includes(key.toLowerCase()) || SWITCH_WINDOW.test(key.toLowerCase());

/** Les touches tenues ensemble, modificateurs d'abord : « ctrl+f9 ». */
export const joinKeys = (keys: readonly string[]) => {
  const rank = (key: string) => (MODIFIERS.includes(key.toLowerCase()) ? 0 : 1);
  return [...keys].sort((a, b) => rank(a) - rank(b)).join("+");
};
