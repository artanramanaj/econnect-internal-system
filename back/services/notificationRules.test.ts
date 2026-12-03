import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { AUDIENCE, recipientIds, sentAsSystem } from "./notificationRules.js";

/*
 * Who a notification is addressed to, who is left out, and what recipients
 * see as its sender.
 */

describe("notification audiences", () => {
  it("sends a quote waiting for approval to the people who can approve it", () => {
    assert.deepEqual(AUDIENCE.QUOTE_PENDING_APPROVAL, ["quote.approve"]);
  });

  it("sends an accepted quote to everyone who may run a project: admins and project managers", () => {
    assert.deepEqual(AUDIENCE.QUOTE_ACCEPTED, ["project.manage"]);
  });

  it("sends a new registration to the people who can activate the account", () => {
    assert.deepEqual(AUDIENCE.USER_REGISTERED, ["admin.users", "admin.users.non_admin"]);
  });

  it("leaves an approval and a rejection to name their recipient: whoever saved the quote", () => {
    assert.equal(AUDIENCE.QUOTE_APPROVED, undefined);
    assert.equal(AUDIENCE.QUOTE_REJECTED, undefined);
  });
});

describe("notification recipients", () => {
  it("never tells the person who caused the event", () => {
    assert.deepEqual(recipientIds([1, 2, 3], 2), [1, 3]);
  });

  it("tells each person once, even when they qualify twice", () => {
    assert.deepEqual(recipientIds([4, 5, 4, 5, 6], null), [4, 5, 6]);
  });

  it("is empty when the only candidate is the person who caused it", () => {
    assert.deepEqual(recipientIds([7], 7), []);
  });

  it("keeps everyone when nobody signed in caused it (a registration)", () => {
    assert.deepEqual(recipientIds([1, 2], null), [1, 2]);
  });
});

describe("notification sender", () => {
  it("shows the system as the sender of every automatic notification", () => {
    assert.equal(sentAsSystem("QUOTE_ACCEPTED", false), true);
    assert.equal(sentAsSystem("QUOTE_REJECTED", false), true);
    assert.equal(sentAsSystem("USER_REGISTERED", false), true);
  });

  it("shows the system as the sender of a manual notification from a super admin", () => {
    assert.equal(sentAsSystem("MANUAL", true), true);
  });

  it("shows the admin's own name on a manual notification from an admin", () => {
    assert.equal(sentAsSystem("MANUAL", false), false);
  });
});
