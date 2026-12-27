import { expect, it } from "vitest";

import { readAgain } from "./read-again";

it("waits for the read that overtook its own", async () => {
  const seen: string[] = [];
  let left = 2;
  await readAgain({
    start: () => {
      seen.push("overtaken");
      return Promise.resolve();
    },
    isReading: () => left > 0,
    join: () => {
      left -= 1;
      seen.push("joined");
      return Promise.resolve();
    },
  });
  expect(seen).toEqual(["overtaken", "joined", "joined"]);
});
