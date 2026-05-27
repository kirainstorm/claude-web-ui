/**
 * Per-directory mutex to serialize concurrent Claude Code CLI queries.
 * Two CLI processes in the same working directory can conflict on shared
 * settings files (~/.claude/, .claude/), causing internal errors like
 * "TypeError: B.allowedTools is not iterable".
 *
 * Designed to be synchronous in the non-contention case so that callers
 * don't incur an async suspension point when there's nothing to wait for.
 */
export class QueryMutex {
  /** Promise chain tracking the active lock per directory. */
  private locks = new Map<string, Promise<void>>();
  /** Resolve function for the currently-active lock holder. Waiters register
   * their resolve only when they become active (after the previous lock resolves). */
  private releaseFns = new Map<string, () => void>();

  /**
   * Acquire the lock for a directory. Returns a Promise to await if there is
   * a running query in the same directory, or undefined if the lock is free.
   */
  acquire(cwd?: string): Promise<void> | undefined {
    const key = cwd || "__default__";
    const currentLock = this.locks.get(key);

    let release: () => void;
    const newLock = new Promise<void>((r) => {
      release = r;
    });
    this.locks.set(key, newLock);

    if (!currentLock) {
      // No active lock — proceed immediately
      this.releaseFns.set(key, release!);
      return undefined;
    }

    // Wait for the active lock to resolve, then become the new active holder
    return currentLock.then(() => {
      this.releaseFns.set(key, release!);
    });
  }

  /** Release the lock so the next query in the same directory can proceed. */
  release(cwd?: string): void {
    const key = cwd || "__default__";
    const releaseFn = this.releaseFns.get(key);
    if (releaseFn) {
      this.releaseFns.delete(key);
      this.locks.delete(key);
      releaseFn();
    }
  }
}
