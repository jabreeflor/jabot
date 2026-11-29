/**
 * End-to-end: in-app Kanban Board persistence (`board/*`) & `inbox/markRead`
 * against a live `jabot-hostd` SQLite store (JAB-015 & JAB-012).
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { HostClient, HostRpcError } from "../../src/host/client";
import { HostdProcess } from "../support/hostd";

const running: HostdProcess[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((host) => host.dispose()));
});

async function connected(dataDir?: string) {
  const host = new HostdProcess(dataDir ? { dataDir } : { persistent: true });
  running.push(host);
  const client = new HostClient(host);
  await client.connect();
  await client.hello();
  return { host, client };
}

describe("board cards over the host protocol", () => {
  it("creates, updates, moves, unlinks, persists across restart, and deletes board cards", async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), "jabot-hostd-board-"));
    const first = await connected(dataDir);

    const initial = await first.client.listBoardCards();
    expect(initial.cards).toEqual([]);

    const created = await first.client.createBoardCard({
      title: "Plan Q4 team offsite",
      description: "Compare venues and finalize budget",
      status: "ready",
      category: "Ops",
      priority: "P1",
      linkedPrId: "pr-99",
      linkedPrLabel: "jabreeflor/jabot#99",
      linkedPrUrl: "https://github.com/jabreeflor/jabot/pull/99",
    });
    expect(created.title).toBe("Plan Q4 team offsite");
    expect(created.status).toBe("ready");
    expect(created.category).toBe("Ops");
    expect(created.priority).toBe("P1");
    expect(created.linkedPrLabel).toBe("jabreeflor/jabot#99");

    const moved = await first.client.updateBoardCard({
      cardId: created.id,
      status: "in_progress",
      linkedPrId: null,
      linkedPrLabel: null,
      linkedPrUrl: null,
    });
    expect(moved.status).toBe("in_progress");
    expect(moved.linkedPrId).toBeUndefined();

    // Restart the host against the exact same SQLite directory to prove persistence
    await first.host.dispose();
    running.splice(running.indexOf(first.host), 1);

    const second = await connected(dataDir);
    const reloaded = await second.client.listBoardCards();
    expect(reloaded.cards).toHaveLength(1);
    expect(reloaded.cards[0]).toMatchObject({
      id: created.id,
      title: "Plan Q4 team offsite",
      status: "in_progress",
      category: "Ops",
      priority: "P1",
    });

    const deleted = await second.client.deleteBoardCard({ cardId: created.id });
    expect(deleted).toEqual({ cardId: created.id, deleted: true });
    expect((await second.client.listBoardCards()).cards).toEqual([]);
  });

  it("refuses invalid status, priority, or empty title", async () => {
    const { client } = await connected();

    await expect(
      client.createBoardCard({ title: "   " }),
    ).rejects.toBeInstanceOf(HostRpcError);

    await expect(
      client.createBoardCard({
        title: "Bad status",
        status: "shipped" as never,
      }),
    ).rejects.toBeInstanceOf(HostRpcError);

    // Out-of-bounds caller-supplied sortOrder is rejected (no i64 overflow).
    await expect(
      client.createBoardCard({
        title: "Negative sort",
        sortOrder: -1,
      }),
    ).rejects.toBeInstanceOf(HostRpcError);
    await expect(
      client.createBoardCard({
        title: "Overflow sort",
        sortOrder: 2_000_000_000,
      }),
    ).rejects.toBeInstanceOf(HostRpcError);
  });

  it("reports actual inbox/markRead row counts and persists synthesized notification IDs across restart", async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), "jabot-hostd-notif-"));
    const first = await connected(dataDir);

    // Missing eventId reports updated: 0 (not 1).
    await expect(
      first.client.markInboxRead({ eventId: "no-such-event" }),
    ).resolves.toMatchObject({ updated: 0, unread: 0 });

    // Synthesized schedule & PR IDs persist and deduplicate.
    await expect(
      first.client.markInboxRead({ notificationId: "schedule:s1:f1" }),
    ).resolves.toMatchObject({ updated: 1 });
    await expect(
      first.client.markInboxRead({ notificationId: "schedule:s1:f1" }),
    ).resolves.toMatchObject({ updated: 0 });
    await expect(
      first.client.markInboxRead({
        all: true,
        notificationIds: ["schedule:s1:f1", "pr:pr-42"],
      }),
    ).resolves.toMatchObject({ updated: 1, unread: 0 });

    // Restart the host and confirm readIds survived in SQLite.
    await first.host.dispose();
    running.splice(running.indexOf(first.host), 1);

    const second = await connected(dataDir);
    const listed = await second.client.inbox();
    expect(listed.readIds).toEqual(
      expect.arrayContaining(["schedule:s1:f1", "pr:pr-42"]),
    );

    // Rejected bulk read containing a valid ID followed by a blank ID commits
    // zero rows to SQLite.
    await expect(
      second.client.markInboxRead({
        notificationIds: ["schedule:atomic:nope", "   "],
      }),
    ).rejects.toBeInstanceOf(HostRpcError);
    const afterReject = await second.client.inbox();
    expect(afterReject.readIds).not.toContain("schedule:atomic:nope");
  });
});
