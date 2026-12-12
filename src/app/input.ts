/**
 * The keyboard queue. Keys are queued as they are typed (WordStar's
 * typeahead) and consumed by the program's single command loop, which awaits
 * them. Before the loop blocks waiting for a key, the screen is redrawn, so
 * the display catches up only when typing pauses, as in WordStar.
 */
import type { Key } from "./keys";

export class Interrupt extends Error {
  constructor() {
    super("interrupted");
  }
}

export class Input {
  private queue: Key[] = [];
  private waiter: ((k: Key | null) => void) | null = null;
  /** The time limit of the current wait for a key (0 = none); a short one is a pause, not idleness. */
  waitMs = 0;
  private timer: number | undefined;
  /** Set when ^U cancelled pending expansions; commands may check and clear it. */
  interrupted = false;
  /** Called before blocking on an empty queue (redraw the screen). */
  onIdle: () => void = () => {};
  /** Keys handled immediately, outside the queue (e.g. zoom, settings). Return true if consumed. */
  intercept: (k: Key) => boolean = () => false;

  push(k: Key) {
    if (this.intercept(k)) return;
    // ^U interrupts shorthand and function-key expansions still waiting to run (e.g. a looping shorthand).
    if (k.k === "^U" && this.queue.some((q) => q.synthetic)) {
      this.queue = this.queue.filter((q) => !q.synthetic);
      this.interrupted = true;
    }
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      window.clearTimeout(this.timer);
      w(k);
    } else this.queue.push(k);
  }

  /** Put keys at the front of the queue (expansions of function keys, shorthand). */
  unshift(keys: Key[]) {
    this.queue.unshift(...keys);
  }

  get pending(): boolean {
    return this.queue.length > 0;
  }

  /** Look at the next queued key without taking it. */
  peekQueued(): Key | null {
    return this.queue[0] ?? null;
  }

  /** Remove all typeahead. */
  flush() {
    this.queue = [];
  }

  /**
   * Keys that run an action of their own wherever the program is waiting
   * (e.g. the settings screen), then the wait continues. An action that
   * returns true hands the key on to whoever is waiting, as well.
   */
  special: Record<string, () => Promise<void | boolean>> = {};
  private inSpecial = false;

  async next(): Promise<Key> {
    for (;;) {
      const k = await this.rawNext();
      const act = this.special[k.k];
      if (!act || this.inSpecial) return k;
      this.inSpecial = true;
      let handOn = false;
      try {
        handOn = (await act()) === true;
      } finally {
        this.inSpecial = false;
      }
      if (handOn) return k;
      this.onIdle();
    }
  }

  private rawNext(): Promise<Key> {
    const k = this.queue.shift();
    if (k) return Promise.resolve(k);
    this.onIdle();
    return new Promise<Key>((resolve) => {
      this.waitMs = 0;
      this.waiter = (key) => resolve(key!);
    });
  }

  /** The next key, or null if none arrives within ms (the screen is redrawn first). */
  async nextWithin(ms: number): Promise<Key | null> {
    const k = await this.rawNextWithin(ms);
    if (!k || this.inSpecial || !this.special[k.k]) return k;
    // A special key (settings) during a timed wait: run it, then behave as if the time ran out.
    this.queue.unshift(k);
    return this.next().then((key) => {
      this.queue.unshift(key);
      return null;
    });
  }

  private rawNextWithin(ms: number): Promise<Key | null> {
    const k = this.queue.shift();
    if (k) return Promise.resolve(k);
    this.onIdle();
    return new Promise<Key | null>((resolve) => {
      this.waiter = resolve;
      this.waitMs = ms;
      this.timer = window.setTimeout(() => {
        if (this.waiter === resolve) {
          this.waiter = null;
          this.waitMs = 0;
          resolve(null);
        }
      }, ms);
    });
  }

  /** Wait ms without consuming keys (returns early if a key arrives). */
  async pause(ms: number): Promise<void> {
    if (this.queue.length) return;
    const k = await this.nextWithin(ms);
    if (k) this.queue.unshift(k);
  }
}
