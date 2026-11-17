export type Throttle = <T>(task: () => Promise<T>) => Promise<T>;

export function createThrottle(minIntervalMs: number): Throttle {
  let tail: Promise<unknown> = Promise.resolve();
  let lastStart = 0;

  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(async () => {
      const wait = lastStart + minIntervalMs - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      lastStart = Date.now();
      return task();
    });
    tail = run.catch(() => undefined);
    return run;
  };
}
