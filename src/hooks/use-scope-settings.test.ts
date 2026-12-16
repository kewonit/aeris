import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { useScopeSettings } from "./use-scope-settings";

function Probe() {
  const { preset, settings, state } = useScopeSettings();
  return createElement(
    "output",
    null,
    `${preset} ${settings.range} ${state.sets.enroute.range}`,
  );
}

test("the server renders the scope with the default settings", () => {
  assert.equal(
    renderToStaticMarkup(createElement(Probe)),
    "<output>terminal 40 80</output>",
  );
});
