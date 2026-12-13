/** Runs `work` on what `next` hands out, `limit` at a time, until it has nothing left. */
export async function drain<T>(
  next: () => T | undefined,
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  const worker = async () => {
    for (let item = next(); item !== undefined; item = next()) await work(item);
  };
  await Promise.all(Array.from({ length: limit }, worker));
}
