/*
 * Who is listening right now: every signed-in browser tab that is showing EMS
 * holds one open response (Server-Sent Events), kept here by user. Publishing
 * writes an event to each open stream of the people it concerns.
 *
 * In memory, so it knows only the streams of this process. EMS runs as one
 * Node process; run as several, `publish` would have to go through Postgres
 * LISTEN/NOTIFY so that every process hears it.
 */

/** All the hub needs of a response: Express's Response is one, and so is a test's stand-in. */
export interface Stream {
  write(chunk: string): unknown;
}

/** `notification`: one that was just created. `unread`: the person's unread count changed. */
export type StreamEvent = "notification" | "unread";

const streams = new Map<number, Set<Stream>>();

/**
 * One event on the wire. JSON never contains a raw line break, so the data is
 * always a single `data:` line.
 */
export function sseFrame(event: StreamEvent, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Registers an open stream; the returned function takes it out again. */
export function join(userId: number, stream: Stream): () => void {
  const mine = streams.get(userId) ?? new Set<Stream>();
  mine.add(stream);
  streams.set(userId, mine);

  return () => {
    mine.delete(stream);
    if (mine.size === 0 && streams.get(userId) === mine) streams.delete(userId);
  };
}

/** Writes the event to every open stream of each of these people. */
export function publish(userIds: Iterable<number>, event: StreamEvent, data: unknown): void {
  const frame = sseFrame(event, data);

  for (const userId of new Set(userIds)) {
    for (const stream of streams.get(userId) ?? []) {
      try {
        stream.write(frame);
      } catch (err) {
        // A socket that died between its close event and now: its own close
        // handler takes it out; the others still get theirs.
        console.error("Could not write to a notification stream", err);
      }
    }
  }
}

/** How many streams are open, for a person or in all. */
export function openStreams(userId?: number): number {
  if (userId !== undefined) return streams.get(userId)?.size ?? 0;
  let total = 0;
  for (const mine of streams.values()) total += mine.size;
  return total;
}
