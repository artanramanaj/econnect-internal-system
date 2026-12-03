import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { join, openStreams, publish, sseFrame, type Stream } from "./notificationHub.js";

/*
 * The live stream's registry: an event reaches every open tab of the people it
 * concerns, and nobody else.
 */

/** A stand-in for an open response: it remembers what was written to it. */
function tab(): Stream & { written: string[] } {
  const written: string[] = [];
  return { written, write: (chunk: string) => written.push(chunk) };
}

describe("notification hub", () => {
  it("frames an event as one Server-Sent Event, ended by a blank line", () => {
    assert.equal(sseFrame("unread", { unread: 3 }), 'event: unread\ndata: {"unread":3}\n\n');
  });

  it("keeps the data on a single line, whatever the text contains", () => {
    const frame = sseFrame("notification", { body: "first line\nsecond line" });
    assert.equal(frame.split("\n").length, 4); // event, data, and the blank line's two ends
    assert.ok(frame.includes("first line\\nsecond line"));
  });

  it("writes an event to the recipient's stream and to nobody else's", () => {
    const pm = tab();
    const admin = tab();
    const leavePm = join(101, pm);
    const leaveAdmin = join(102, admin);

    publish([101], "notification", { id: 1 });

    assert.deepEqual(pm.written, [sseFrame("notification", { id: 1 })]);
    assert.deepEqual(admin.written, []);
    leavePm();
    leaveAdmin();
  });

  it("writes to every tab the recipient has open", () => {
    const first = tab();
    const second = tab();
    const leaveFirst = join(103, first);
    const leaveSecond = join(103, second);

    publish([103], "unread", { unread: 0 });

    assert.equal(first.written.length, 1);
    assert.equal(second.written.length, 1);
    leaveFirst();
    leaveSecond();
  });

  it("writes once to a person named twice", () => {
    const only = tab();
    const leave = join(104, only);

    publish([104, 104], "notification", { id: 2 });

    assert.equal(only.written.length, 1);
    leave();
  });

  it("stops writing to a stream that has left, and forgets a person with none open", () => {
    const gone = tab();
    const leave = join(105, gone);
    assert.equal(openStreams(105), 1);

    leave();
    publish([105], "notification", { id: 3 });

    assert.deepEqual(gone.written, []);
    assert.equal(openStreams(105), 0);
  });

  it("still reaches the others when one stream fails to write", () => {
    const broken: Stream = {
      write: () => {
        throw new Error("socket closed");
      },
    };
    const healthy = tab();
    const leaveBroken = join(106, broken);
    const leaveHealthy = join(107, healthy);

    publish([106, 107], "notification", { id: 4 });

    assert.equal(healthy.written.length, 1);
    leaveBroken();
    leaveHealthy();
  });
});
