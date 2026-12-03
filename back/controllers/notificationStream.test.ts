import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express, { type NextFunction, type Request, type Response } from "express";
import { openStreams, publish, sseFrame } from "../services/notificationHub.js";
import { getStream } from "./notificationsController.js";

/*
 * The live stream over real HTTP: the controller behind a real Express server,
 * read by a real streaming client. No database — the hub is in memory, and
 * `authenticate` is replaced by a stand-in that says who is asking and when
 * their token expires.
 */

/** Stands in for `authenticate`. */
function signedInAs(expiresInMs: number) {
  return (req: Request, _res: Response, next: NextFunction) => {
    req.user = {
      userId: Number(req.params.userId),
      username: "someone",
      roles: [],
      // Whole seconds, as in a real token.
      exp: Math.ceil((Date.now() + expiresInMs) / 1000),
    };
    next();
  };
}

/** Reads a stream frame by frame (a frame ends with a blank line). */
function reader(response: globalThis.Response) {
  const body = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffered = "";

  return {
    /** The next frame, or null once the server has ended the stream. */
    async next(): Promise<string | null> {
      for (;;) {
        const end = buffered.indexOf("\n\n");
        if (end !== -1) {
          const frame = buffered.slice(0, end + 2);
          buffered = buffered.slice(end + 2);
          return frame;
        }
        const { done, value } = await body.read();
        if (done) return null;
        buffered += decoder.decode(value, { stream: true });
      }
    },
  };
}

/** Fails instead of hanging when something expected never arrives. */
function within<T>(ms: number, what: string, promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what}: nothing within ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function until(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`${what}: still not so after 2 s`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("notification stream", () => {
  let server: http.Server;
  let base: string;

  before(async () => {
    const app = express();
    // A session with a long time left, and one about to expire.
    app.get("/long/:userId", signedInAs(60_000), getStream);
    app.get("/short/:userId", signedInAs(1_000), getStream);

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it("answers as an event stream that proxies must not buffer, and tells the browser when to retry", async () => {
    const abort = new AbortController();
    const response = await fetch(`${base}/long/201`, { signal: abort.signal });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/event-stream");
    assert.equal(response.headers.get("cache-control"), "no-cache, no-transform");
    assert.equal(response.headers.get("x-accel-buffering"), "no");
    assert.equal(await within(1_000, "the first frame", reader(response).next()), "retry: 1000\n\n");

    abort.abort();
  });

  it("delivers a published notification at once, to its recipient only", async () => {
    const abort = new AbortController();
    const recipient = reader(await fetch(`${base}/long/202`, { signal: abort.signal }));
    const bystander = reader(await fetch(`${base}/long/203`, { signal: abort.signal }));
    await recipient.next(); // retry
    await bystander.next();
    await until(() => openStreams(202) === 1 && openStreams(203) === 1, "both streams joined");

    const started = Date.now();
    publish([202], "notification", { id: 1, type: "QUOTE_REJECTED" });
    const frame = await within(1_000, "the pushed notification", recipient.next());

    assert.equal(frame, sseFrame("notification", { id: 1, type: "QUOTE_REJECTED" }));
    assert.ok(Date.now() - started < 500, "pushed, not waited for");

    // The bystander's next frame is its own, not the recipient's.
    publish([203], "unread", { unread: 0 });
    assert.equal(
      await within(1_000, "the bystander's own event", bystander.next()),
      sseFrame("unread", { unread: 0 }),
    );

    abort.abort();
  });

  it("forgets a stream once its browser has gone", async () => {
    const abort = new AbortController();
    const stream = reader(await fetch(`${base}/long/204`, { signal: abort.signal }));
    await stream.next();
    await until(() => openStreams(204) === 1, "the stream joined");

    abort.abort();

    await until(() => openStreams(204) === 0, "the stream left");
  });

  it("ends the stream when the session token that opened it expires", async () => {
    const stream = reader(await fetch(`${base}/short/205`));
    assert.equal(await stream.next(), "retry: 1000\n\n");

    // The token has at most two seconds left (whole seconds, rounded up).
    assert.equal(await within(3_000, "the end of the stream", stream.next()), null);
    await until(() => openStreams(205) === 0, "the ended stream left");
  });
});
