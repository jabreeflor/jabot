/**
 * Browser axe with contrast enabled (#234).
 *
 * jsdom unit tests keep contrast off. This suite paints. Critical and serious
 * findings fail; every violation is attached to the report. Exceptions live
 * in `support/a11y.ts` and must be named one rule at a time.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect } from "@playwright/test";

import {
  FOLDER_REGISTER,
  THREAD_OPEN,
  type FolderView,
} from "../../src/host/protocol";

import { test } from "./fixtures";
import { expectNoSeriousBrowserA11yViolations, scanA11y } from "./support/a11y";
import { openApp } from "./support/page";
import { rpc } from "./support/rpc";
import { settingsButton } from "./ui";
import {
  putChiefOnFakeAcp,
  seedPermissionAsk,
  seedSchedule,
} from "./support/seed";

test.describe("browser axe @a11y @smoke", () => {
  test("fails on a nameless button, so contrast-on axe is not a no-op", async ({
    app,
    browser,
  }) => {
    const opened = await openApp(browser, app);
    try {
      await opened.page.evaluate(() => {
        const button = document.createElement("button");
        button.type = "button";
        button.style.color = "#ccc";
        button.style.background = "#ddd";
        button.textContent = "";
        document.body.appendChild(button);
      });
      const results = await scanA11y(opened.page);
      const ids = results.violations.map((violation) => violation.id);
      expect(ids.join(" ")).toMatch(/button-name|color-contrast/);
    } finally {
      await opened.close();
    }
  });

  test("onboarding", async ({ app, browser }) => {
    const opened = await openApp(browser, app, { firstRun: true });
    try {
      await expectNoSeriousBrowserA11yViolations(
        opened.page,
        test.info(),
        "onboarding",
      );
    } finally {
      await opened.close();
    }
  });

  test("sidebar and conversation", async ({ app, browser }) => {
    await putChiefOnFakeAcp(app.url);
    const opened = await openApp(browser, app);
    try {
      await expect(opened.page.getByLabel("Message Chief")).toBeVisible();
      await expectNoSeriousBrowserA11yViolations(
        opened.page,
        test.info(),
        "sidebar-stream",
      );
    } finally {
      await opened.close();
    }
  });

  test("inbox permission card", async ({ app, browser }) => {
    await seedPermissionAsk(app.url);
    const opened = await openApp(browser, app);
    try {
      await opened.page.getByRole("button", { name: /^Notifications/ }).click();
      await expect(
        opened.page.getByRole("heading", { name: "Notifications" }),
      ).toBeVisible();
      await expect(opened.page.getByText("Permission")).toBeVisible();
      await expectNoSeriousBrowserA11yViolations(
        opened.page,
        test.info(),
        "inbox-permission",
      );
    } finally {
      await opened.close();
    }
  });

  test("new chat and open harness listbox", async ({ app, browser }) => {
    const opened = await openApp(browser, app);
    try {
      await opened.page.getByRole("button", { name: "New chat" }).click();
      await expect(
        opened.page.getByRole("region", { name: "New chat" }),
      ).toBeVisible();
      await expectNoSeriousBrowserA11yViolations(
        opened.page,
        test.info(),
        "new-chat",
      );
      await opened.page.getByRole("button", { name: /^Harness:/ }).click();
      await expect(opened.page.getByRole("listbox")).toBeVisible();
      await expectNoSeriousBrowserA11yViolations(
        opened.page,
        test.info(),
        "new-chat-harness",
      );
    } finally {
      await opened.close();
    }
  });

  test("settings", async ({ app, browser }) => {
    const opened = await openApp(browser, app);
    try {
      await settingsButton(opened.page).click();
      await expect(
        opened.page.getByRole("heading", { name: "Settings" }),
      ).toBeVisible();
      await expectNoSeriousBrowserA11yViolations(
        opened.page,
        test.info(),
        "settings",
      );
    } finally {
      await opened.close();
    }
  });

  // JAB-001 / review item 7: Delete is the one red item, and red on a card
  // tinted with its own red is where contrast quietly fails. Scanned in both
  // themes, at rest and with Delete under the hover and focus highlight —
  // the states a jsdom test cannot paint.
  for (const theme of ["light", "dark"] as const) {
    test(`thread context menu, Delete highlighted (${theme})`, async ({
      app,
      browser,
    }) => {
      const dir = mkdtempSync(path.join(tmpdir(), "jabot-menu-a11y-"));
      const folder = await rpc<FolderView>(app.url, FOLDER_REGISTER, {
        path: dir,
        name: `menu-${theme}`,
      });
      const title = `Menu contrast ${theme}`;
      await rpc(app.url, THREAD_OPEN, {
        threadId: `t-menu-a11y-${theme}`,
        title,
        cwd: dir,
        harnessId: "fake-acp",
        folderId: folder.folderId,
        useCheckout: true,
      });
      const opened = await openApp(browser, app, { theme });
      try {
        const row = opened.page.getByRole("button", {
          name: new RegExp(`^${title}`),
        });
        await expect(row).toBeVisible({ timeout: 20_000 });
        await row.click({ button: "right" });
        const menu = opened.page.getByRole("menu");
        await expect(menu).toBeVisible();
        await expectNoSeriousBrowserA11yViolations(
          opened.page,
          test.info(),
          `thread-menu-${theme}`,
        );
        const remove = menu.getByRole("menuitem", { name: /^Delete/ });
        await remove.focus();
        await expect(remove).toBeFocused();
        await expectNoSeriousBrowserA11yViolations(
          opened.page,
          test.info(),
          `thread-menu-${theme}-delete-focus`,
        );
        await remove.hover();
        await expectNoSeriousBrowserA11yViolations(
          opened.page,
          test.info(),
          `thread-menu-${theme}-delete-hover`,
        );
      } finally {
        await opened.close();
      }
    });
  }

  test("schedules", async ({ app, browser }) => {
    await seedSchedule(app.url);
    const opened = await openApp(browser, app);
    try {
      await opened.page.getByRole("button", { name: "Schedules" }).click();
      await expect(opened.page.getByText("Morning triage")).toBeVisible();
      await expectNoSeriousBrowserA11yViolations(
        opened.page,
        test.info(),
        "schedules",
      );
    } finally {
      await opened.close();
    }
  });

  test("pr board, sign-in dialog, and error banner", async ({
    app,
    browser,
  }) => {
    const opened = await openApp(browser, app);
    try {
      await opened.page.getByRole("button", { name: /^Pull requests/ }).click();
      await expect(
        opened.page.getByRole("heading", { name: "Pull requests" }),
      ).toBeVisible();
      await expectNoSeriousBrowserA11yViolations(
        opened.page,
        test.info(),
        "pr-board",
      );

      const signIn = opened.page.getByRole("button", {
        name: "Sign in with GitHub",
      });
      if (await signIn.isVisible()) {
        await signIn.click();
        const dialog = opened.page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        await expectNoSeriousBrowserA11yViolations(
          opened.page,
          test.info(),
          "pr-signin",
        );

        const token = opened.page.getByLabel(/paste it here/);
        if (await token.count()) {
          await token.fill("ghp_not-a-real-token");
          await opened.page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
          await expect(opened.page.getByRole("alert")).toBeVisible({
            timeout: 15_000,
          });
          await expectNoSeriousBrowserA11yViolations(
            opened.page,
            test.info(),
            "pr-signin-error",
          );
        }
      }
    } finally {
      await opened.close();
    }
  });
});
