import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { afterCommit, openQueue, settle } from "./afterCommit.js";

/*
 * What waits for a commit runs after it, and only after it: a notification is
 * never pushed for a transaction that rolled back.
 */

describe("after commit", () => {
  it("runs the queued jobs once the transaction has committed, in order", () => {
    const tx = {};
    const ran: string[] = [];
    openQueue(tx);
    afterCommit(tx, () => ran.push("first"));
    afterCommit(tx, () => ran.push("second"));

    assert.deepEqual(ran, [], "nothing runs before the commit");
    settle(tx, true);
    assert.deepEqual(ran, ["first", "second"]);
  });

  it("drops the queued jobs when the transaction rolled back", () => {
    const tx = {};
    const ran: string[] = [];
    openQueue(tx);
    afterCommit(tx, () => ran.push("never"));

    settle(tx, false);
    assert.deepEqual(ran, []);
  });

  it("runs each job once: settling again does nothing", () => {
    const tx = {};
    let runs = 0;
    openQueue(tx);
    afterCommit(tx, () => runs++);

    settle(tx, true);
    settle(tx, true);
    assert.equal(runs, 1);
  });

  it("keeps each transaction's jobs to itself", () => {
    const committed = {};
    const rolledBack = {};
    const ran: string[] = [];
    openQueue(committed);
    openQueue(rolledBack);
    afterCommit(committed, () => ran.push("committed"));
    afterCommit(rolledBack, () => ran.push("rolled back"));

    settle(rolledBack, false);
    settle(committed, true);
    assert.deepEqual(ran, ["committed"]);
  });

  it("runs the remaining jobs when one of them throws", () => {
    const tx = {};
    const ran: string[] = [];
    openQueue(tx);
    afterCommit(tx, () => {
      throw new Error("a stream broke");
    });
    afterCommit(tx, () => ran.push("still ran"));

    // The failure is logged, not thrown: the data is already committed.
    const original = console.error;
    console.error = () => {};
    try {
      settle(tx, true);
    } finally {
      console.error = original;
    }
    assert.deepEqual(ran, ["still ran"]);
  });

  it("refuses a transaction that was not opened with transaction()", () => {
    assert.throws(() => afterCommit({}, () => {}), /transaction\(\)/);
  });
});
