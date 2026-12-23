import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DEFAULT_SCOPE_SETTINGS, SCOPE_STORAGE_KEY, SCOPE_STORAGE_VERSION } from "@/lib/scope/settings";
import type { ScopeState } from "@/lib/scope/types";

import { useScopeSettings } from "./use-scope-settings";

function Probe() {
  const { preset, settings, state } = useScopeSettings();
  return createElement(
    "output",
    null,
    `${preset} ${settings.range} ${state.sets.enroute.range}`,
  );
}

/** Hands the hook's result out of a render, for driving the store directly. */
function Capture({ onRender }: { onRender: (api: ReturnType<typeof useScopeSettings>) => void }) {
  onRender(useScopeSettings());
  return null;
}

test("the server renders the scope with the default settings", () => {
  assert.equal(
    renderToStaticMarkup(createElement(Probe)),
    "<output>plain 25 60</output>",
  );
});

test("a visit opens the address's look and saves each look's changes apart", (t) => {
  let api: ReturnType<typeof useScopeSettings> | undefined;
  renderToStaticMarkup(
    createElement(Capture, {
      onRender: (value) => {
        api = value;
      },
    }),
  );
  assert.ok(api);
  const { update, setPreset, reset } = api;

  // A save from before the plain look, and a link to the en-route one.
  const stored = new Map<string, string>([
    [
      SCOPE_STORAGE_KEY,
      JSON.stringify({ v: 1, data: { preset: "terminal", sets: { terminal: { range: 120 } } } }),
    ],
  ]);
  const location = { pathname: "/scope/jfk", search: "?mode=enrt", hash: "" };
  const addresses: string[] = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: {
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => void stored.set(key, value),
      },
      location,
      history: {
        state: null,
        replaceState: (_state: unknown, _title: string, url: string) => {
          addresses.push(url);
          const at = url.indexOf("?");
          location.search = at < 0 ? "" : url.slice(at);
        },
      },
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });

  const settle = (): ScopeState => {
    t.mock.timers.tick(300);
    const raw = stored.get(SCOPE_STORAGE_KEY);
    assert.ok(raw);
    const envelope = JSON.parse(raw) as { v: number; data: ScopeState };
    assert.equal(envelope.v, SCOPE_STORAGE_VERSION);
    return envelope.data;
  };

  update("range", 100);
  let saved = settle();
  assert.equal(saved.preset, "enroute");
  assert.equal(saved.sets.enroute.range, 100);
  // The old save's terminal range went with it.
  assert.deepEqual(saved.sets.terminal, DEFAULT_SCOPE_SETTINGS.terminal);
  assert.deepEqual(saved.sets.plain, DEFAULT_SCOPE_SETTINGS.plain);
  assert.equal(addresses.at(-1), "/scope/jfk?range=100&mode=enrt");

  setPreset("plain");
  update("range", 30);
  saved = settle();
  assert.equal(saved.preset, "plain");
  assert.equal(saved.sets.plain.range, 30);
  assert.equal(saved.sets.enroute.range, 100);
  assert.equal(addresses.at(-1), "/scope/jfk?range=30");

  setPreset("terminal");
  update("history", 8);
  saved = settle();
  assert.equal(saved.preset, "terminal");
  assert.equal(saved.sets.terminal.history, 8);
  assert.equal(saved.sets.plain.history, 5);
  assert.equal(addresses.at(-1), "/scope/jfk?mode=trml");

  reset();
  setPreset("plain");
  reset();
  saved = settle();
  assert.deepEqual(saved.sets.terminal, DEFAULT_SCOPE_SETTINGS.terminal);
  assert.deepEqual(saved.sets.plain, DEFAULT_SCOPE_SETTINGS.plain);
  assert.equal(saved.sets.enroute.range, 100);
  assert.equal(addresses.at(-1), "/scope/jfk");
});
