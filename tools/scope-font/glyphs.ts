/*
 * Aeris Scope: the terminal scope's lettering, drawn for Aeris.
 *
 * Approach radars letter in wide, even capitals one pixel thick. Each
 * glyph here is a few strokes on a grid 7 wide and 9 tall, so at 12 px it
 * lands on whole pixels, and at any other size it is still a clean line.
 * Corners are cut, not curved; the zero is rounder than the letter O.
 *
 * "x,y x,y; x,y x,y": strokes from the top left, y down, pixel centres.
 * A stroke of one point is a dot.
 */
export const GLYPHS: Readonly<Record<string, string>> = {
  A: "0,8 0,3 3,0 6,3 6,8; 0,5 6,5",
  B: "0,4 5,4 6,5 6,7 5,8 0,8 0,0 5,0 6,1 6,3 5,4",
  C: "6,1 5,0 1,0 0,1 0,7 1,8 5,8 6,7",
  D: "0,0 0,8 4,8 6,6 6,2 4,0 0,0",
  E: "6,0 0,0 0,8 6,8; 0,4 4,4",
  F: "6,0 0,0 0,8; 0,4 4,4",
  G: "6,1 5,0 1,0 0,1 0,7 1,8 5,8 6,7 6,4 3,4",
  H: "0,0 0,8; 6,0 6,8; 0,4 6,4",
  I: "1,0 5,0; 3,0 3,8; 1,8 5,8",
  J: "2,0 6,0; 5,0 5,7 4,8 1,8 0,7 0,6",
  K: "0,0 0,8; 6,0 2,4 6,8; 0,4 2,4",
  L: "0,0 0,8 6,8",
  M: "0,8 0,0 3,4 6,0 6,8",
  N: "0,8 0,0; 0,1 6,7; 6,0 6,8",
  O: "1,0 5,0 6,1 6,7 5,8 1,8 0,7 0,1 1,0",
  P: "0,8 0,0 5,0 6,1 6,3 5,4 0,4",
  Q: "1,0 5,0 6,1 6,7 5,8 1,8 0,7 0,1 1,0; 4,6 6,8",
  R: "0,8 0,0 5,0 6,1 6,3 5,4 0,4; 3,4 6,8",
  S: "6,1 5,0 1,0 0,1 0,3 1,4 5,4 6,5 6,7 5,8 1,8 0,7",
  T: "0,0 6,0; 3,0 3,8",
  U: "0,0 0,7 1,8 5,8 6,7 6,0",
  V: "0,0 0,2 3,8 6,2 6,0",
  W: "0,0 0,3 1,8 3,4 5,8 6,3 6,0",
  X: "0,0 6,8; 6,0 0,8",
  Y: "0,0 3,4 6,0; 3,4 3,8",
  Z: "0,0 6,0 0,8 6,8",
  "0": "2,0 4,0 6,2 6,6 4,8 2,8 0,6 0,2 2,0",
  "1": "1,2 3,0 3,8; 1,8 5,8",
  "2": "0,1 1,0 5,0 6,1 6,3 0,8 6,8",
  "3": "0,1 1,0 5,0 6,1 6,3 5,4 2,4; 5,4 6,5 6,7 5,8 1,8 0,7",
  "4": "5,8 5,0 0,5 0,6 6,6",
  "5": "6,0 0,0 0,3 5,3 6,4 6,7 5,8 1,8 0,7",
  "6": "5,0 2,0 0,2 0,7 1,8 5,8 6,7 6,5 5,4 0,4",
  "7": "0,0 6,0 2,8",
  // Pinched and chamfered, so it is never taken for a B.
  "8": "2,4 1,3 1,1 2,0 4,0 5,1 5,3 4,4 2,4 0,6 0,7 1,8 5,8 6,7 6,6 4,4",
  "9": "6,4 1,4 0,3 0,1 1,0 5,0 6,1 6,6 4,8 1,8",
  ".": "3,8",
  ",": "3,8 2,10",
  ":": "3,3; 3,7",
  ";": "3,3; 3,7 2,9",
  "/": "6,0 0,8",
  "\\": "0,0 6,8",
  "-": "1,4 5,4",
  "+": "3,1 3,7; 0,4 6,4",
  "*": "3,1 3,7; 0.5,2.5 5.5,5.5; 5.5,2.5 0.5,5.5",
  "#": "2,1 2,7; 4,1 4,7; 0,3 6,3; 0,5 6,5",
  "(": "4,0 2,2 2,6 4,8",
  ")": "2,0 4,2 4,6 2,8",
  "[": "4,0 2,0 2,8 4,8",
  "]": "2,0 4,0 4,8 2,8",
  "<": "5,1 1,4 5,7",
  ">": "1,1 5,4 1,7",
  "=": "1,3 5,3; 1,5 5,5",
  "'": "3,0 3,2",
  '"': "2,0 2,2; 4,0 4,2",
  "?": "0,1 1,0 5,0 6,1 6,3 3,5; 3,8",
  "!": "3,0 3,5; 3,8",
  "%": "6,0 0,8; 1,1; 5,7",
  "&": "6,8 1,2 1,1 2,0 4,0 5,1 5,2 0,6 0,7 1,8 4,8 6,5",
  "@": "5,8 1,8 0,7 0,1 1,0 5,0 6,1 6,5 3,5 3,3 6,3",
  _: "0,9 6,9",
  "|": "3,0 3,8",
  "\u00a9": "1.5,0 4.5,0 6,1.5 6,6.5 4.5,8 1.5,8 0,6.5 0,1.5 1.5,0; 3.9,2.7 2.3,2.7 2.3,5.3 3.9,5.3",
  "\u00b0": "2,0 4,0 4,2 2,2 2,0",
  "\u00b7": "3,4",
  "\u00d7": "1,2 5,6; 5,2 1,6",
  "\u2013": "0,4 6,4",
  "\u2014": "0,4 6,4",
  "\u2019": "3,0 3,2",
  "\u2026": "1,8; 3,8; 5,8",
  "\u2039": "4,1 1,4 4,7",
  "\u203a": "2,1 5,4 2,7",
  "\u2190": "0,4 6,4; 2,2 0,4 2,6",
  "\u2191": "3,8 3,0; 1,2 3,0 5,2",
  "\u2192": "0,4 6,4; 4,2 6,4 4,6",
  "\u2193": "3,0 3,8; 1,6 3,8 5,6",
  "\u2212": "1,4 5,4",
};

/** Letters with no base form of their own under Unicode decomposition. */
const PLAIN_LETTER: Readonly<Record<string, string>> = {
  "\u00df": "S",
  "\u00d8": "O",
  "\u00f8": "O",
  "\u0110": "D",
  "\u0111": "D",
  "\u0131": "I",
  "\u0141": "L",
  "\u0142": "L",
};

/**
 * Every character the face covers and the glyph it is drawn with. A
 * console has capitals only and no accents, so small and accented letters
 * are drawn as their plain capitals.
 */
export function characterMap(): Map<number, string> {
  const map = new Map<number, string>();
  for (const glyph of Object.keys(GLYPHS)) map.set(glyph.codePointAt(0)!, glyph);
  map.set(0xa0, " ");
  map.set(0x20, " ");
  const letters = [...Array(26).keys()].map((i) => 0x61 + i);
  for (let code = 0xc0; code <= 0x24f; code += 1) letters.push(code);
  for (const code of letters) {
    if (map.has(code)) continue;
    const ch = String.fromCodePoint(code);
    const base = PLAIN_LETTER[ch] ?? ch.normalize("NFD")[0].toUpperCase();
    if (/^[A-Z]$/.test(base)) map.set(code, base);
  }
  return map;
}
