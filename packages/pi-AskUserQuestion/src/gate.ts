interface SlotLease {
  readonly generation: number;
  release(): void;
}

export interface Slot {
  acquireSlot(signal?: AbortSignal): Promise<SlotLease>;
  drainQueue(error: Error): void;
}

export function createSlot(): Slot {
  let active = false;
  let generation = 0;
  const queue: Array<(err?: unknown) => void> = [];

  function makeLease(): SlotLease {
    const mine = generation;
    return {
      generation: mine,
      release() {
        if (generation !== mine) return;
        generation += 1;
        active = false;
        const next = queue.shift();
        if (next) next();
      },
    };
  }

  return {
    acquireSlot(signal?: AbortSignal): Promise<SlotLease> {
      if (signal?.aborted) {
        return Promise.reject(new DOMException("Aborted", "AbortError"));
      }
      if (!active) {
        active = true;
        return Promise.resolve(makeLease());
      }
      return new Promise<SlotLease>((resolve, reject) => {
        const onAbort = () => {
          const index = queue.indexOf(proceed);
          if (index !== -1) queue.splice(index, 1);
          reject(new DOMException("Aborted", "AbortError"));
        };
        const proceed = (err?: unknown) => {
          signal?.removeEventListener("abort", onAbort);
          if (err) {
            reject(err);
          } else {
            active = true;
            resolve(makeLease());
          }
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        queue.push(proceed);
      });
    },
    drainQueue(error: Error): void {
      const waiting = queue.splice(0);
      for (const proceed of waiting) proceed(error);
    },
  };
}
