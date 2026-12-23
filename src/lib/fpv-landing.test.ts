import assert from "node:assert/strict";
import test from "node:test";

import { landingHasPlayedOut } from "./fpv-landing";

test("first person waits for the landing to be seen, not only reported", () => {
  const slowed = { reportedSpeed: 8, groundMs: 25_000 };
  // Reported taxiing, but on screen still in the air, then rolling out.
  for (const drawn of [
    { onGround: false, speed: 60 },
    { onGround: true, speed: 40 },
  ]) {
    assert.equal(landingHasPlayedOut({ ...slowed, drawn }), false);
  }
  assert.equal(
    landingHasPlayedOut({ ...slowed, drawn: { onGround: true, speed: 14 } }),
    true,
  );
});

test("a landing that is not drawn goes by its reports, and none lasts for ever", () => {
  assert.equal(
    landingHasPlayedOut({ drawn: null, reportedSpeed: 40, groundMs: 5_000 }),
    false,
  );
  assert.equal(
    landingHasPlayedOut({ drawn: null, reportedSpeed: 8, groundMs: 5_000 }),
    true,
  );
  assert.equal(
    landingHasPlayedOut({
      drawn: { onGround: true, speed: 30 },
      reportedSpeed: 30,
      groundMs: 61_000,
    }),
    true,
  );
});
