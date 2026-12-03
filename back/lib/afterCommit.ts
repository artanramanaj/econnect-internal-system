import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "./prisma.js";

/*
 * Work that has to wait for a commit: telling a browser about a notification
 * may only happen once the row it speaks of is really there, and never for a
 * transaction that rolled back.
 *
 * `transaction()` is prisma.$transaction plus a queue; anything running inside
 * it adds to that queue with `afterCommit(tx, job)`. The jobs run once the
 * transaction has committed, in the order they were queued, and are dropped
 * if it throws.
 */

type Tx = Prisma.TransactionClient;
type Job = () => void;

export interface TransactionOptions {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
}

// Keyed by the transaction client itself, which every function inside the
// transaction is already handed.
const queues = new WeakMap<object, Job[]>();

/** Starts the queue of a transaction that is beginning. */
export function openQueue(tx: object): void {
  queues.set(tx, []);
}

/**
 * Runs `job` once the transaction `tx` belongs to has committed. Throws on a
 * transaction that was not opened with `transaction()`: its jobs would never
 * run, and that is better found on the first call than never.
 */
export function afterCommit(tx: object, job: Job): void {
  const queue = queues.get(tx);
  if (!queue) {
    throw new Error("afterCommit() needs a transaction opened with transaction()");
  }
  queue.push(job);
}

/** The transaction is over: run what it queued if it committed, drop it if not. */
export function settle(tx: object, committed: boolean): void {
  const queue = queues.get(tx) ?? [];
  queues.delete(tx);
  if (!committed) return;

  for (const job of queue) {
    try {
      job();
    } catch (err) {
      // The data is committed; a failed follow-up must not turn that into an error.
      console.error("An after-commit job failed", err);
    }
  }
}

/** prisma.$transaction, plus the after-commit jobs queued inside it. */
export async function transaction<T>(
  run: (tx: Tx) => Promise<T>,
  options?: TransactionOptions,
): Promise<T> {
  let handle: Tx | undefined;

  try {
    const result = await prisma.$transaction((tx) => {
      handle = tx;
      openQueue(tx);
      return run(tx);
    }, options);
    if (handle) settle(handle, true);
    return result;
  } catch (err) {
    if (handle) settle(handle, false);
    throw err;
  }
}
