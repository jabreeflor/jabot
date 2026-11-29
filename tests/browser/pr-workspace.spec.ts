/**
 * PR workspace against a synthetic repo and a fixture `gh`.
 *
 * No real tokens, no live GitHub. The fixture answers GraphQL and auth; it
 * does not claim API compatibility. Vite sees the fixture on PATH before
 * jabot-hostd starts — same contract as `tests/e2e/pr.test.ts`.
 */
import { fakeAcpRuntime } from "../support/hostd";
import { browserTest, expect } from "./fixtures";
import { addOrigin, tempRepository } from "./helpers/git";
import {
  createFakeGh,
  refuseCheckRuns,
  setGhMode,
  signInAsBoardPrAuthor,
  writeBoardPr,
  type FakeGh,
} from "./helpers/gh";
import { captureEvidence, openConnectedApp } from "./ui";

let gh: FakeGh;
const test = browserTest(() => {
  gh = createFakeGh();
  writeBoardPr(gh);
  return { pathPrefix: [gh.dir] };
});

test.describe("PR workspace", () => {
  test("sign-in refusal, board search/filter, details, reopen, failed refresh", async ({
    page,
    jabot,
  }) => {
    const repo = tempRepository();
    addOrigin(repo.dir, "git@github.com:jabreeflor/jabot.git");
    const folder = await jabot.rpc<{ folderId: string; cwd: string }>(
      "folder/register",
      {
        path: repo.dir,
        name: "jabot",
      },
    );
    await jabot.rpc("thread/open", {
      threadId: "t-auth",
      title: "Auth migration",
      cwd: folder.cwd,
      harnessId: "fake-acp",
      folderId: folder.folderId,
      runtime: fakeAcpRuntime("execute"),
    });
    await jabot.rpc("session/prompt", {
      threadId: "t-auth",
      content: "https://github.com/jabreeflor/jabot/pull/23",
    });

    const deadline = Date.now() + 15_000;
    let listed = {
      pullRequests: [] as Array<{ number: number; title: string }>,
    };
    while (Date.now() < deadline) {
      listed = await jabot.rpc("pr/list");
      if (listed.pullRequests.length > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(listed.pullRequests.length).toBeGreaterThan(0);

    await jabot.rpc("pr/refresh");
    const filled = await jabot.rpc<{ pullRequests: Array<{ title: string }> }>(
      "pr/list",
    );
    expect(
      filled.pullRequests.some((pr) => /Migrate auth/i.test(pr.title)),
    ).toBe(true);

    await openConnectedApp(page, jabot.baseURL);
    await page.getByRole("button", { name: /^Pull requests/ }).click();
    await expect(
      page.getByRole("heading", { name: "Pull requests" }),
    ).toBeVisible();
    await captureEvidence(page, "pr-board");

    await page.getByRole("button", { name: "Sign in with GitHub" }).click();
    await expect(
      page.getByRole("heading", { name: "Sign in to GitHub" }),
    ).toBeVisible();
    await page
      .getByPlaceholder("ghp_… or github_pat_…")
      .fill("ghp_badtokenvalue");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText(/Bad credentials/i);
    await expect(
      page.getByRole("heading", { name: "Sign in to GitHub" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    await expect(page.getByText("Migrate auth to sessions")).toBeVisible();
    await page.getByLabel("Search pull requests").fill("toolchain");
    await expect(
      page.getByText("No pull requests match these filters"),
    ).toBeVisible();
    await page.getByLabel("Search pull requests").fill("auth");
    await expect(page.getByText("Migrate auth to sessions")).toBeVisible();

    await page.getByRole("tab", { name: /^Draft/ }).click();
    await expect(
      page.getByText("No pull requests match these filters"),
    ).toBeVisible();
    await page.getByRole("tab", { name: /^Open/ }).click();
    await expect(page.getByText("Migrate auth to sessions")).toBeVisible();

    await page
      .getByRole("button", { name: "Migrate auth to sessions" })
      .click();
    await expect(
      page.getByRole("heading", { name: /Migrate auth to sessions/ }),
    ).toBeVisible();
    await page.getByRole("button", { name: /Open coding session/ }).click();
    await expect(
      page.getByRole("heading", { name: "Auth migration" }),
    ).toBeVisible();

    await page.getByRole("button", { name: /^Pull requests/ }).click();
    setGhMode(gh, "fail");
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: /fail|unavailable|refresh/i }),
    ).toBeVisible();

    setGhMode(gh, "ok");
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
  });

  /*
   * Codex review of #320, findings 2 and 4, against the real host: the
   * check-runs read is refused (one green commit status is all that answers)
   * and the session that opened the PR has been deleted. The page must not
   * call that green, and nothing may offer to open the missing thread.
   */
  test("refused check-runs read partial, and a deleted session offers no Open session", async ({
    page,
    jabot,
  }) => {
    const repo = tempRepository();
    addOrigin(repo.dir, "git@github.com:jabreeflor/jabot.git");
    const folder = await jabot.rpc<{ folderId: string; cwd: string }>(
      "folder/register",
      { path: repo.dir, name: "jabot" },
    );
    await jabot.rpc("thread/open", {
      threadId: "t-auth",
      title: "Auth migration",
      cwd: folder.cwd,
      harnessId: "fake-acp",
      folderId: folder.folderId,
      runtime: fakeAcpRuntime("execute"),
    });
    await jabot.rpc("session/prompt", {
      threadId: "t-auth",
      content: "https://github.com/jabreeflor/jabot/pull/23",
    });
    const deadline = Date.now() + 15_000;
    let listed = { pullRequests: [] as Array<{ threadState?: string }> };
    while (Date.now() < deadline) {
      listed = await jabot.rpc("pr/list");
      if (listed.pullRequests.length > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(listed.pullRequests.length).toBeGreaterThan(0);
    await jabot.rpc("pr/refresh");

    refuseCheckRuns(gh);
    await jabot.rpc("thread/delete", { threadId: "t-auth" });
    // Signed in, `pr/mine` answers for #23 and keeps the deleted session's
    // id on it — the id alone must not draw an "Open session" control.
    signInAsBoardPrAuthor(gh);
    const mine = await jabot.rpc<{
      pullRequests: Array<{
        number: number;
        threadId?: string;
        threadState?: string;
      }>;
    }>("pr/mine");
    expect(mine.pullRequests.find((pr) => pr.number === 23)).toMatchObject({
      threadId: "t-auth",
      threadState: "deleted",
    });

    await openConnectedApp(page, jabot.baseURL);
    await page.getByRole("button", { name: /^Pull requests/ }).click();
    await expect(page.getByText("Migrate auth to sessions")).toBeVisible();
    // No session chip on the row.
    await expect(
      page.getByRole("button", { name: "Auth migration" }),
    ).toHaveCount(0);
    await captureEvidence(page, "pr-board-deleted-session");

    await page
      .getByRole("button", { name: "Migrate auth to sessions" })
      .click();
    const merge = page.locator(".pr-mergebox");
    await expect(merge).toContainText("Checks could not be fully loaded");
    await expect(page.getByText("All checks have passed")).toHaveCount(0);
    await expect(
      page.getByRole("complementary", { name: "Pull request details" }),
    ).toContainText("Checks could not be fully loaded");
    await expect(
      page.getByRole("button", { name: "Open session" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Open coding session/ }),
    ).toHaveCount(0);
    await captureEvidence(page, "pr-detail-partial-checks");

    await page.getByRole("tab", { name: /^Checks/ }).click();
    await expect(
      page.getByRole("heading", { name: "Checks could not be fully loaded" }),
    ).toBeVisible();
    await expect(page.getByText(/Resource not accessible/)).toBeVisible();
    await expect(page.getByText("ci/legacy")).toBeVisible();
    await captureEvidence(page, "pr-detail-partial-checks-tab");
  });

  /*
   * Codex re-review of #320: the session is deleted *after* its PR page is
   * open. The page used to keep drawing the row it was opened from, and the
   * signed-in board let `pr/mine`'s older "active" outvote `pr/list`'s
   * "deleted" — so "Open session" stayed up. The next board poll must take
   * both session controls off the open page, and the chip off the row.
   */
  test("a session deleted while its PR page is open loses its controls on the next poll", async ({
    page,
    jabot,
  }) => {
    test.setTimeout(150_000);
    const repo = tempRepository();
    addOrigin(repo.dir, "git@github.com:jabreeflor/jabot.git");
    const folder = await jabot.rpc<{ folderId: string; cwd: string }>(
      "folder/register",
      { path: repo.dir, name: "jabot" },
    );
    await jabot.rpc("thread/open", {
      threadId: "t-auth",
      title: "Auth migration",
      cwd: folder.cwd,
      harnessId: "fake-acp",
      folderId: folder.folderId,
      runtime: fakeAcpRuntime("execute"),
    });
    await jabot.rpc("session/prompt", {
      threadId: "t-auth",
      content: "https://github.com/jabreeflor/jabot/pull/23",
    });
    const deadline = Date.now() + 15_000;
    let listed = { pullRequests: [] as Array<unknown> };
    while (Date.now() < deadline) {
      listed = await jabot.rpc("pr/list");
      if (listed.pullRequests.length > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(listed.pullRequests.length).toBeGreaterThan(0);
    await jabot.rpc("pr/refresh");
    // Signed in, so the board also holds `pr/mine`'s row for #23 — asked
    // once, while the session was still there.
    signInAsBoardPrAuthor(gh);

    await openConnectedApp(page, jabot.baseURL);
    await page.getByRole("button", { name: /^Pull requests/ }).click();
    await expect(
      page.getByRole("button", { name: "Auth migration", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Migrate auth to sessions" })
      .click();
    const details = page.getByRole("complementary", {
      name: "Pull request details",
    });
    await expect(details).toContainText("Linked session");
    await expect(
      page.getByRole("button", { name: "Open session" }),
    ).toBeVisible();
    await captureEvidence(page, "pr-detail-session-live");

    await jabot.rpc("thread/delete", { threadId: "t-auth" });
    // The host stops listing a deleted thread's PR — which is exactly why
    // the board must not let `pr/mine`'s older row speak for the session.
    const after = await jabot.rpc<{ pullRequests: Array<{ number: number }> }>(
      "pr/list",
    );
    expect(after.pullRequests.find((pr) => pr.number === 23)).toBeUndefined();
    // No navigation: the board's own poll (a minute, idle) is what notices.
    await expect(
      page.getByRole("button", { name: "Open session" }),
    ).toHaveCount(0, { timeout: 90_000 });
    await expect(details).not.toContainText("Linked session");
    await expect(
      page.getByRole("heading", { level: 1, name: /Migrate auth/ }),
    ).toBeVisible();
    await captureEvidence(page, "pr-detail-session-deleted-while-open");

    await page
      .getByRole("button", { name: "Pull requests", exact: true })
      .click();
    await expect(page.getByText("Migrate auth to sessions")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Auth migration", exact: true }),
    ).toHaveCount(0);
    await captureEvidence(page, "pr-board-session-deleted-while-open");
  });
});
