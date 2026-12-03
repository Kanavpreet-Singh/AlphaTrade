/**
 * Run `fn` over items with bounded concurrency. Never rejects: returns the
 * list of failures as "label: message" so one bad symbol can't stop a refresh.
 */
export async function mapPool<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<unknown>,
  label: (item: T) => string = String,
): Promise<string[]> {
  const queue = [...items];
  const failures: string[] = [];
  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (queue.length) {
        const item = queue.shift()!;
        try {
          await fn(item);
        } catch (e) {
          failures.push(`${label(item)}: ${(e as Error).message}`);
        }
      }
    }),
  );
  return failures;
}
