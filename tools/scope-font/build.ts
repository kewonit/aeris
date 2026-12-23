import { writeFileSync } from "node:fs";
import { buildScopeFont } from "./font";

/** `npm run data:scope-font`: writes the terminal scope's face from its strokes. */
const out = new URL("../../src/components/scope/fonts/aeris-scope.woff", import.meta.url);
const font = buildScopeFont();
writeFileSync(out, font);
console.log(`aeris-scope.woff, ${font.length} bytes`);
