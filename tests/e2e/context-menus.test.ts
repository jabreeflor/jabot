/**
 * End-to-end: the context-menu methods against a live `jabot-hostd` and its
 * SQLite store (JAB-002..008).
 *
 * The unread cards here are real: each thread runs on the fake ACP agent,
 * is folded, finishes its turn with nobody watching, and resurfaces with a
 * `done` card — the same path a user's thread takes. Every write is then read
 * back from a *second* host process on the same data directory, because
 * "persists across reload" is a claim about the disk, not about a cache.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { HostClient, HostRpcError } from "../../src/host/client";
import type { ThreadStateResult } from "../../src/host/protocol";
import { eventTitle } from "../../src/mobile/inbox";
import { fakeAcpRuntime, HostdProcess } from "../support/hostd";

const running: HostdProcess[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((host) => host.dispose()));
});

async function connected(dataDir: string) {
  const host = new HostdProcess({ dataDir });
  running.push(host);
  const client = new HostClient(host);
  await client.connect();
  await client.hello();
  return { host, client };
}

async function restart(first: { host: HostdProcess }, dataDir: string) {
  await first.host.dispose();
  running.splice(running.indexOf(first.host), 1);
  return connected(dataDir);
}

async function settle(
  client: HostClient,
  threadId: string,
  predicate: (state: ThreadStateResult) => boolean,
  timeoutMs = 15_000,
): Promise<ThreadStateResult> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await client.threadState({ threadId });
    if (predicate(state)) return state;
    if (Date.now() > deadline) {
      throw new Error(`${threadId} never settled: ${JSON.stringify(state)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

/** A folder thread that has come back with an unread `done` card. */
async function resurfaced(
  client: HostClient,
  folderId: string,
  cwd: string,
  threadId: string,
  title: string,
  botId?: string,
) {
  await client.openThread({
    threadId,
    title,
    cwd,
    folderId,
    harnessId: "claude",
    runtime: fakeAcpRuntime(),
    ...(botId ? { botId } : {}),
  });
  await client.fold({ threadId });
  await client.prompt({ threadId, content: `work on ${title}` });
  return settle(client, threadId, (s) => s.state === "resurfaced");
}

async function setup() {
  const dataDir = mkdtempSync(path.join(tmpdir(), "jabot-hostd-menus-"));
  const first = await connected(dataDir);
  const dir = mkdtempSync(path.join(tmpdir(), "jabot-menus-folder-"));
  const folder = await first.client.registerFolder({ path: dir, name: "web" });
  return { dataDir, first, folder };
}

describe("thread context menu over the host protocol", () => {
  it("marks one thread read, renames it, and both survive a restart", async () => {
    const { dataDir, first, folder } = await setup();
    const { client } = first;
    await resurfaced(client, folder.folderId, folder.cwd, "t-a", "Auth");
    await resurfaced(client, folder.folderId, folder.cwd, "t-b", "Billing");
    const listed = await client.inbox();
    expect(listed.unread).toBe(2);
    const siblingCard = listed.events.find((e) => e.threadId === "t-b")!.id;

    // A grouped bell row can name another thread's card, and an id no row
    // the host minted. Neither is this thread's, so neither is cleared.
    const read = await client.markThreadRead({
      threadId: "t-a",
      notificationIds: [siblingCard, "req-synth-a"],
    });
    expect(read.updated).toBe(1); // t-a's own card, nothing else
    expect(read.unread).toBe(1);
    expect((await client.threadState({ threadId: "t-a" })).unread).toBe(0);
    // The sibling's card is still owed.
    expect((await client.threadState({ threadId: "t-b" })).unread).toBe(1);
    // Mark read moves nothing: the row is still resurfaced, still in the
    // sidebar.
    expect((await client.threadState({ threadId: "t-a" })).state).toBe(
      "resurfaced",
    );

    const renamed = await client.renameThread({
      threadId: "t-a",
      title: "  Ship OAuth  ",
    });
    expect(renamed.title).toBe("Ship OAuth");
    await expect(
      client.renameThread({ threadId: "t-a", title: "   " }),
    ).rejects.toBeInstanceOf(HostRpcError);
    await expect(
      client.renameThread({ threadId: "t-a", title: "x".repeat(201) }),
    ).rejects.toBeInstanceOf(HostRpcError);

    const second = await restart(first, dataDir);
    const inbox = await second.client.inbox();
    expect(inbox.unread).toBe(1);
    expect(inbox.readIds ?? []).not.toContain("req-synth-a");
    expect(inbox.events.find((e) => e.id === siblingCard)?.readAt).toBeFalsy();
    const { folders } = await second.client.listFolders();
    const titles = folders.flatMap((f) => f.threads.map((t) => t.title));
    expect(titles).toContain("Ship OAuth");
    // The bell row quotes the new title too.
    const card = inbox.events.find((event) => event.threadId === "t-a")!;
    expect(card.threadTitle).toBe("Ship OAuth");
    // …and the row the bell draws says the new name, not the stored
    // "Auth finished" (JAB-003).
    expect(card.title).toBe("Auth finished");
    expect(eventTitle(card)).toBe("Ship OAuth finished");
  });

  it("keeps an archived thread in the store and deletes only the target", async () => {
    const { dataDir, first, folder } = await setup();
    const { client } = first;
    for (const [id, title] of [
      ["t-keep", "Keep"],
      ["t-arch", "Archive me"],
      ["t-del", "Delete me"],
    ]) {
      await client.openThread({
        threadId: id,
        title,
        cwd: folder.cwd,
        folderId: folder.folderId,
        harnessId: "claude",
        runtime: fakeAcpRuntime(),
      });
    }
    await client.archiveThread({ threadId: "t-arch" });
    await client.deleteThread({ threadId: "t-del" });

    const second = await restart(first, dataDir);
    const { folders } = await second.client.listFolders();
    const listed = folders.flatMap((f) => f.threads.map((t) => t.threadId));
    expect(listed).toEqual(["t-keep"]);
    // Archived is still a readable row, for the Archived filter to list.
    const archived = await second.client.threadState({ threadId: "t-arch" });
    expect(archived.state).toBe("archived");
    expect(archived.title).toBe("Archive me");
    // Deleted is refused by rename and mark-read alike.
    await expect(
      second.client.renameThread({ threadId: "t-del", title: "Back" }),
    ).rejects.toBeInstanceOf(HostRpcError);
    await expect(
      second.client.markThreadRead({ threadId: "t-del" }),
    ).rejects.toBeInstanceOf(HostRpcError);
  });
});

describe("bot context menu over the host protocol", () => {
  it("pins in order, replaces a slot without touching either bot, and persists", async () => {
    const { dataDir, first } = await setup();
    const { client } = first;
    const make = (name: string) =>
      client.createBot({ name, harnessId: "claude", instructions: name });
    const writer = await make("Writer");
    const scout = await make("Scout");
    const critic = await make("Critic");
    const standing = await client.botThread({ botId: writer.botId });

    expect(
      (await client.pinBot({ botId: scout.botId, pinned: true })).pinned,
    ).toEqual([scout.botId]);
    expect(
      (await client.pinBot({ botId: writer.botId, pinned: true })).pinned,
    ).toEqual([scout.botId, writer.botId]);

    // Writer's slot goes to Critic; Writer drops back, untouched.
    const swapped = await client.replacePinnedBot({
      botId: writer.botId,
      withBotId: critic.botId,
    });
    expect(swapped.pinned).toEqual([scout.botId, critic.botId]);
    // A pinned replacement trades places instead.
    const traded = await client.replacePinnedBot({
      botId: scout.botId,
      withBotId: critic.botId,
    });
    expect(traded.pinned).toEqual([critic.botId, scout.botId]);
    await expect(
      client.pinBot({ botId: "chief", pinned: true }),
    ).rejects.toBeInstanceOf(HostRpcError);

    const second = await restart(first, dataDir);
    const crew = await second.client.listCrew();
    expect(crew.bots.map((bot) => bot.name).slice(0, 3)).toEqual([
      "Chief",
      "Critic",
      "Scout",
    ]);
    const after = crew.bots.find((bot) => bot.botId === writer.botId);
    expect(after?.pinnedOrder).toBeUndefined();
    expect(after?.instructions).toBe("Writer");
    // Same standing thread, same row, after the swap and the restart.
    const again = await second.client.botThread({ botId: writer.botId });
    expect(again.threadId).toBe(standing.threadId);
  });

  it("marks every thread a bot owns read in one call, and only that bot's", async () => {
    const { dataDir, first, folder } = await setup();
    const { client } = first;
    const grok = await client.createBot({
      name: "Grok",
      harnessId: "claude",
      instructions: "Research.",
    });
    const scout = await client.createBot({
      name: "Scout",
      harnessId: "claude",
      instructions: "Watch.",
    });
    await resurfaced(
      client,
      folder.folderId,
      folder.cwd,
      "t-g1",
      "One",
      grok.botId,
    );
    await resurfaced(
      client,
      folder.folderId,
      folder.cwd,
      "t-g2",
      "Two",
      grok.botId,
    );
    await resurfaced(
      client,
      folder.folderId,
      folder.cwd,
      "t-s1",
      "Three",
      scout.botId,
    );

    const before = await client.listCrew();
    expect(before.bots.find((b) => b.botId === grok.botId)?.unread).toBe(2);
    // Two cards, two threads; each thread counted once (JAB-007).
    expect(before.bots.find((b) => b.botId === grok.botId)?.unreadThreads).toBe(
      2,
    );
    expect(
      before.bots.find((b) => b.botId === scout.botId)?.unreadThreads,
    ).toBe(1);
    // Every bot thread's owner, whatever page the cards are on.
    const owners = (await client.inbox()).threadBots ?? {};
    expect(owners["t-g1"]).toBe(grok.botId);
    expect(owners["t-s1"]).toBe(scout.botId);

    const swept = await client.markBotRead({ botId: grok.botId });
    expect(swept.updated).toBe(2);
    expect(swept.unread).toBe(1);

    const second = await restart(first, dataDir);
    const crew = await second.client.listCrew();
    expect(crew.bots.find((b) => b.botId === grok.botId)?.unread).toBe(0);
    expect(crew.bots.find((b) => b.botId === scout.botId)?.unread).toBe(1);
    expect((await second.client.inbox()).unread).toBe(1);
    await expect(
      second.client.markBotRead({ botId: "nobody" }),
    ).rejects.toBeInstanceOf(HostRpcError);
  });
});
