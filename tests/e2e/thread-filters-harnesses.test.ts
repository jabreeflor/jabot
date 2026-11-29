/**
 * End-to-end host contract for JAB-017 (folderless thread visibility),
 * JAB-018 (archived threads + bot associations in `folder/list`), and
 * JAB-019 (multi-harness tracking across open, branch, and restart).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { HostClient } from "../../src/host/client";
import { FOLDER_SCRATCH, THREAD_CHANGED } from "../../src/host/protocol";
import { fakeAcpRuntime, HostdProcess } from "../support/hostd";

const running: HostdProcess[] = [];
const tempDirs: string[] = [];

async function connectWithDataDir(dataDir: string) {
  const host = new HostdProcess({ dataDir });
  running.push(host);
  const client = new HostClient(host);
  await client.connect();
  const hello = await client.hello();
  return { host, client, hello };
}

afterEach(async () => {
  await Promise.all(running.splice(0).map((h) => h.dispose()));
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("folderless threads, archived listing, and participating harnesses", () => {
  it("persists unfoldered threads, archived threads, and multi-harness tracking across restart", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "jabot-pr5-e2e-"));
    tempDirs.push(dataDir);

    const first = await connectWithDataDir(dataDir);
    expect(first.hello.methods).toContain(FOLDER_SCRATCH);
    expect(first.hello.notifications).toContain(THREAD_CHANGED);
    const threadChangedEvents: Array<{ threadId?: string; kind?: string }> = [];
    first.client.onNotification((n) => {
      if (n.method === THREAD_CHANGED && n.params) {
        threadChangedEvents.push(
          n.params as { threadId?: string; kind?: string },
        );
      }
    });

    const scratch = await first.client.scratchWorkspace();
    expect(scratch.path).toBeTruthy();

    // 1. Folderless multi-harness thread appears in unfolderedThreads
    const opened = await first.client.openThread({
      threadId: "t-quick-e2e",
      title: "heyyy",
      cwd: scratch.path,
      harnessId: "claude",
      harnesses: ["claude", "agy"],
      botId: "chief",
      runtime: fakeAcpRuntime(),
    });
    expect(opened.harnesses).toEqual(["claude", "agy"]);
    await vi.waitFor(() => {
      expect(threadChangedEvents).toContainEqual(
        expect.objectContaining({ threadId: "t-quick-e2e", kind: "opened" }),
      );
    });

    // 2. Standing bot thread stays out of unfolderedThreads
    const standing = await first.client.botThread({ botId: "chief" });
    expect(standing.threadId.startsWith("bot-")).toBe(true);

    // 3. Branching a folderless multi-harness thread preserves harnesses & visibility
    await first.client.prompt({
      threadId: "t-quick-e2e",
      content: "hello from e2e",
    });
    const transcript = await first.client.threadTranscript({
      threadId: "t-quick-e2e",
    });
    const branched = await first.client.branchThread({
      threadId: "t-quick-e2e",
      throughSeq: transcript.headSeq,
    });
    expect(branched.harnesses).toEqual(["claude", "agy"]);

    // 4. Archiving moves the branch into archivedThreads and emits thread/changed
    await first.client.archiveThread({ threadId: branched.threadId });
    await vi.waitFor(() => {
      expect(threadChangedEvents).toContainEqual(
        expect.objectContaining({
          threadId: branched.threadId,
          kind: "archived",
        }),
      );
    });

    const beforeRestart = await first.client.listFolders();
    expect(beforeRestart.unfolderedThreads?.map((t) => t.threadId)).toEqual([
      "t-quick-e2e",
    ]);
    expect(beforeRestart.unfolderedThreads?.[0].harnesses).toEqual([
      "claude",
      "agy",
    ]);
    expect(beforeRestart.unfolderedThreads?.[0].botIds).toEqual(["chief"]);
    expect(beforeRestart.archivedThreads?.map((t) => t.threadId)).toEqual([
      branched.threadId,
    ]);
    expect(beforeRestart.archivedThreads?.[0].harnesses).toEqual([
      "claude",
      "agy",
    ]);

    // 5. Full host restart preserves unfoldered threads, archived threads, and harnesses
    await first.host.dispose();
    running.pop();

    const second = await connectWithDataDir(dataDir);
    const afterRestart = await second.client.listFolders();
    expect(afterRestart.unfolderedThreads?.map((t) => t.threadId)).toEqual([
      "t-quick-e2e",
    ]);
    expect(afterRestart.unfolderedThreads?.[0].harnesses).toEqual([
      "claude",
      "agy",
    ]);
    expect(afterRestart.archivedThreads?.map((t) => t.threadId)).toEqual([
      branched.threadId,
    ]);

    // 6. Reopening an archived thread restores it to unfolderedThreads and emits thread/changed
    const reopenedEvents: Array<{ threadId?: string; kind?: string }> = [];
    second.client.onNotification((n) => {
      if (n.method === THREAD_CHANGED && n.params) {
        reopenedEvents.push(n.params as { threadId?: string; kind?: string });
      }
    });
    await second.client.reopenThread({ threadId: branched.threadId });
    await vi.waitFor(() => {
      expect(reopenedEvents).toContainEqual(
        expect.objectContaining({
          threadId: branched.threadId,
          kind: "reopened",
        }),
      );
    });
    const afterReopen = await second.client.listFolders();
    expect(
      afterReopen.unfolderedThreads?.map((t) => t.threadId).sort(),
    ).toEqual(["t-quick-e2e", branched.threadId].sort());
    expect(afterReopen.archivedThreads ?? []).toHaveLength(0);

    // 7. Archiving Chief's standing thread emits thread/changed(archived), and
    // a read-only thread/state refresh leaves it archived (never reopens it).
    await second.client.archiveThread({ threadId: standing.threadId });
    await vi.waitFor(() => {
      expect(reopenedEvents).toContainEqual(
        expect.objectContaining({
          threadId: standing.threadId,
          kind: "archived",
        }),
      );
    });
    const standingAfterArchive = await second.client.threadState({
      threadId: standing.threadId,
    });
    expect(standingAfterArchive.state).toBe("archived");
  });
});
