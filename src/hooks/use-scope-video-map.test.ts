import assert from "node:assert/strict";
import { test } from "node:test";
import { videoMapRadiusNm } from "./use-scope-video-map";

test("the video map reaches the screen's corners at the range shown", () => {
  // A terminal scope at its default 40 nm: corners of a wide screen are 82-100 nm out.
  assert.equal(videoMapRadiusNm(40), 100);
  assert.equal(videoMapRadiusNm(5), 60);
  assert.equal(videoMapRadiusNm(60), 150);
  assert.equal(videoMapRadiusNm(100), 250);
  // Past 160 nm range the widest map is the cap.
  assert.equal(videoMapRadiusNm(250), 400);
});
