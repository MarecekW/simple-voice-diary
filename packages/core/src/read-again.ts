/**
 * Reads what the views show again, and resolves once they show it. `start` begins a read, taking
 * the place of one under way; `join` waits for the one under way.
 */
export async function readAgain(reads: {
  start: () => Promise<void>;
  isReading: () => boolean;
  join: () => Promise<void>;
}): Promise<void> {
  // The views are told in a turn of their own after a read has ended. And one that a newer read
  // overtakes ends at once, without its data: then that one is waited for.
  const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
  await reads.start();
  await turn();
  while (reads.isReading()) {
    await reads.join();
    await turn();
  }
}
