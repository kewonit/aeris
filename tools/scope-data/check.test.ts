import test from "node:test";

import { checkScopeData } from "./check";

test("committed scope data matches its manifest and index", async () => {
  await checkScopeData();
});
