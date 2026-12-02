import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  acceptedIn,
  daysSince,
  lastMonths,
  monthKeyOf,
  monthRange,
  quarterOf,
  quotedVsAccepted,
  weightedMarkupPct,
  winRatePct,
  type AcceptedRevision,
  type SentRevision,
} from "./dashboardFigures.js";

/*
 * The sales dashboard's periods and sums. Months are Kosovo's calendar months
 * (UTC+1 in winter, UTC+2 in summer), whatever zone the server runs in.
 */

const at = (iso: string) => new Date(iso);

function sent(quoteId: number, sentAt: string, subtotal: string): SentRevision {
  return { quoteId, sentAt: at(sentAt), subtotal };
}

function accepted(acceptedAt: string, subtotal: string, totalCost = "0.00"): AcceptedRevision {
  return { acceptedAt: at(acceptedAt), subtotal, totalCost };
}

describe("business months", () => {
  it("puts an instant in the month the office calendar shows, not the UTC one", () => {
    // 00:30 on 1 December in Kosovo is still 30 November in UTC.
    assert.equal(monthKeyOf(at("2026-11-30T23:30:00Z")), "2026-12");
    assert.equal(monthKeyOf(at("2026-11-30T22:59:59Z")), "2026-11");
  });

  it("follows summer time", () => {
    // UTC+2: July starts at 22:00 UTC on 30 June.
    assert.equal(monthKeyOf(at("2026-06-30T22:00:00Z")), "2026-07");
    assert.equal(monthKeyOf(at("2026-06-30T21:59:59Z")), "2026-06");
  });

  it("gives a month as the instants it runs between", () => {
    const december = monthRange("2026-12");
    assert.equal(december.from.toISOString(), "2026-11-30T23:00:00.000Z");
    assert.equal(december.to.toISOString(), "2026-12-31T23:00:00.000Z");
  });

  it("keeps a month whole across a clock change", () => {
    // Clocks go forward on 29 March 2026 and back on 25 October 2026.
    const march = monthRange("2026-03");
    assert.equal(march.from.toISOString(), "2026-02-28T23:00:00.000Z");
    assert.equal(march.to.toISOString(), "2026-03-31T22:00:00.000Z");

    const october = monthRange("2026-10");
    assert.equal(october.from.toISOString(), "2026-09-30T22:00:00.000Z");
    assert.equal(october.to.toISOString(), "2026-10-31T23:00:00.000Z");
  });

  it("lists the last months oldest first, across a new year", () => {
    assert.deepEqual(lastMonths(at("2027-02-10T12:00:00Z"), 6), [
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);
    assert.deepEqual(lastMonths(at("2026-12-01T09:00:00Z"), 2), ["2026-11", "2026-12"]);
  });

  it("finds the quarter and its bounds", () => {
    const q4 = quarterOf(at("2026-12-01T10:00:00Z"));
    assert.equal(q4.quarter, 4);
    assert.equal(q4.year, 2026);
    assert.equal(q4.from.toISOString(), "2026-09-30T22:00:00.000Z");
    assert.equal(q4.to.toISOString(), "2026-12-31T23:00:00.000Z");

    assert.equal(quarterOf(at("2026-01-15T10:00:00Z")).quarter, 1);
    assert.equal(quarterOf(at("2026-06-30T21:00:00Z")).quarter, 2);
    // 23:00 in Kosovo on 30 June is Q2; an hour later it is Q3.
    assert.equal(quarterOf(at("2026-06-30T22:00:00Z")).quarter, 3);
  });
});

describe("quoted vs accepted", () => {
  const months = ["2026-09", "2026-10", "2026-11"];
  const asText = (rows: ReturnType<typeof quotedVsAccepted>) =>
    rows.map((row) => [row.month, row.quoted.toFixed(2), row.accepted.toFixed(2)]);

  it("adds up what was sent and what was accepted, month by month", () => {
    const rows = quotedVsAccepted(
      months,
      [sent(1, "2026-10-05T09:00:00Z", "1000.00"), sent(2, "2026-10-08T09:00:00Z", "500.50")],
      [accepted("2026-11-10T09:00:00Z", "1000.00")],
    );
    assert.deepEqual(asText(rows), [
      ["2026-09", "0.00", "0.00"],
      ["2026-10", "1500.50", "0.00"],
      ["2026-11", "0.00", "1000.00"],
    ]);
  });

  it("counts a quote once per month, at the last version sent in it", () => {
    const rows = quotedVsAccepted(
      months,
      [
        sent(1, "2026-10-20T09:00:00Z", "1200.00"), // v1.1, the later one
        sent(1, "2026-10-05T09:00:00Z", "1000.00"), // v1.0
        sent(2, "2026-10-08T09:00:00Z", "500.00"),
      ],
      [],
    );
    assert.equal(rows[1]!.quoted.toFixed(2), "1700.00");
  });

  it("counts a version sent in a later month again there", () => {
    const rows = quotedVsAccepted(
      months,
      [sent(1, "2026-10-05T09:00:00Z", "1000.00"), sent(1, "2026-11-03T09:00:00Z", "1100.00")],
      [],
    );
    assert.deepEqual(
      rows.map((row) => row.quoted.toFixed(2)),
      ["0.00", "1000.00", "1100.00"],
    );
  });

  it("ignores what falls outside the months asked for", () => {
    const rows = quotedVsAccepted(
      months,
      [sent(1, "2026-08-31T09:00:00Z", "999.00")],
      [accepted("2026-12-01T09:00:00Z", "999.00")],
    );
    assert.deepEqual(asText(rows), [
      ["2026-09", "0.00", "0.00"],
      ["2026-10", "0.00", "0.00"],
      ["2026-11", "0.00", "0.00"],
    ]);
  });

  it("files a late-evening send under the month it was in Kosovo", () => {
    // 23:30 UTC on 31 October is 00:30 on 1 November there.
    const rows = quotedVsAccepted(months, [sent(1, "2026-10-31T23:30:00Z", "100.00")], []);
    assert.deepEqual(
      rows.map((row) => row.quoted.toFixed(2)),
      ["0.00", "0.00", "100.00"],
    );
  });

  it("never loses a cent to floating point", () => {
    const tenths = Array.from({ length: 10 }, (_, index) => sent(index + 1, "2026-10-05T09:00:00Z", "0.10"));
    assert.equal(quotedVsAccepted(months, tenths, [])[1]!.quoted.toFixed(2), "1.00");
  });
});

describe("accepted in a month", () => {
  it("counts and sums only that month's acceptances", () => {
    const totals = acceptedIn("2026-11", [
      accepted("2026-11-03T09:00:00Z", "1100.00", "1000.00"),
      accepted("2026-11-20T09:00:00Z", "300.00", "100.00"),
      accepted("2026-10-20T09:00:00Z", "5000.00", "4000.00"),
    ]);
    assert.equal(totals.count, 2);
    assert.equal(totals.subtotal.toFixed(2), "1400.00");
    assert.equal(totals.totalCost.toFixed(2), "1100.00");
  });

  it("is zero for a month with none", () => {
    const totals = acceptedIn("2026-11", []);
    assert.equal(totals.count, 0);
    assert.equal(totals.subtotal.toFixed(2), "0.00");
  });
});

describe("markup over several quotes", () => {
  it("is the markup of their sums", () => {
    assert.equal(weightedMarkupPct("1320.00", "1000.00")!.toFixed(4), "32.0000");
  });

  it("weighs a quote by its size rather than averaging the percentages", () => {
    // 10% on 1000 and 200% on 100: the mean of the two would say 105%.
    assert.equal(weightedMarkupPct("1400.00", "1100.00")!.toFixed(4), "27.2727");
  });

  it("can be negative, and is undefined with no cost", () => {
    assert.equal(weightedMarkupPct("900.00", "1000.00")!.toFixed(4), "-10.0000");
    assert.equal(weightedMarkupPct("500.00", "0.00"), null);
  });
});

describe("win rate", () => {
  it("is the share accepted of the quotes that got their answer", () => {
    assert.equal(winRatePct(7, 2, 1)!.toFixed(4), "70.0000");
    assert.equal(winRatePct(1, 2, 0)!.toFixed(4), "33.3333");
    assert.equal(winRatePct(0, 3, 0)!.toFixed(4), "0.0000");
  });

  it("is undefined when nothing was decided", () => {
    assert.equal(winRatePct(0, 0, 0), null);
  });
});

describe("days waiting", () => {
  it("counts whole days", () => {
    const now = at("2026-12-01T10:00:00Z");
    assert.equal(daysSince(at("2026-11-10T09:00:00Z"), now), 21);
    assert.equal(daysSince(at("2026-12-01T08:00:00Z"), now), 0);
    assert.equal(daysSince(at("2026-11-30T10:00:01Z"), now), 0);
    assert.equal(daysSince(at("2026-11-30T10:00:00Z"), now), 1);
  });

  it("never goes below zero", () => {
    assert.equal(daysSince(at("2026-12-02T10:00:00Z"), at("2026-12-01T10:00:00Z")), 0);
  });
});
