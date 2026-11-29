/**
 * Visual regression for stable product states (#234).
 *
 * Baselines are environment-specific (OS + Playwright project). CI never
 * updates them — see docs/browser-tests.md. Relative clocks are painted
 * over by SCREENSHOT_STYLE; content and layout stay in the picture.
 */
import { expect, type Locator, type Page } from "@playwright/test";

import { browserTest, test } from "./fixtures";
import { createFakeGh } from "./helpers/gh";
import {
  type CaptureTheme,
  type WindowSize,
  FAKE_ACP_REPLY,
} from "./support/constants";
import { openApp, settle } from "./support/page";
import {
  putChiefOnFakeAcp,
  seedChiefConversation,
  seedPermissionAsk,
  seedSchedule,
} from "./support/seed";
import { agentBubble, settingsButton } from "./ui";

/** Logged-out fixture `gh` so the board does not inherit a developer login. */
const prVisual = browserTest(() => ({
  pathPrefix: [createFakeGh().dir],
  extraEnv: { GH_TOKEN: "", GITHUB_TOKEN: "" },
}));

const THEMES: readonly CaptureTheme[] = ["dark", "light"];

async function shot(
  page: Page,
  name: string,
  extraMask: Locator[] = [],
): Promise<void> {
  await settle(page);
  // Soft, so a dark-theme mismatch still renders and checks the light one:
  // one CI run then reports (and uploads actuals for) every stale baseline.
  await expect.soft(page).toHaveScreenshot(`${name}.png`, {
    mask: extraMask,
    maxDiffPixels: 0,
    animations: "disabled",
    caret: "hide",
  });
}

/** Dialog only — the dimmed page behind it AA-drifts across Linux Chromiums. */
async function shotDialog(page: Page, name: string): Promise<void> {
  await settle(page);
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  });
  await expect(page.getByRole("dialog")).toHaveScreenshot(`${name}.png`, {
    maxDiffPixels: 0,
    animations: "disabled",
    caret: "hide",
  });
}

test.describe("stable states @visual", () => {
  test("onboarding", async ({ app, browser }) => {
    for (const theme of THEMES) {
      const sizes: WindowSize[] = ["desktop", "minimum"];
      for (const windowSize of sizes) {
        const opened = await openApp(browser, app, {
          theme,
          windowSize,
          firstRun: true,
        });
        try {
          await expect(
            opened.page.getByRole("heading", {
              name: /What should the crew call you/,
            }),
          ).toBeVisible();
          await shot(opened.page, `onboarding-${theme}-${windowSize}`);
        } finally {
          await opened.close();
        }
      }
    }
  });

  test("sidebar and streamed conversation", async ({ app, browser }) => {
    await seedChiefConversation(app.url);
    for (const theme of THEMES) {
      const sizes: WindowSize[] = ["desktop", "minimum"];
      for (const windowSize of sizes) {
        const opened = await openApp(browser, app, { theme, windowSize });
        try {
          const page = opened.page;
          await page.getByRole("button", { name: /^Chief/ }).click();
          await expect(
            agentBubble(page).filter({ hasText: FAKE_ACP_REPLY }),
          ).toBeVisible();
          await expect(
            page.getByText("hello from the visual suite", { exact: true }),
          ).toBeVisible();
          await shot(page, `sidebar-stream-${theme}-${windowSize}`);
        } finally {
          await opened.close();
        }
      }
    }
  });

  test("inbox permission card @chromium-only", async ({ app, browser }) => {
    await seedPermissionAsk(app.url);
    for (const theme of THEMES) {
      const opened = await openApp(browser, app, {
        theme,
        windowSize: "desktop",
      });
      try {
        await opened.page
          .getByRole("button", { name: /^Notifications/ })
          .click();
        await expect(
          opened.page.getByRole("heading", { name: "Notifications" }),
        ).toBeVisible();
        await expect(opened.page.getByText("Permission")).toBeVisible();
        const allow = opened.page.getByRole("button", { name: "Allow" });
        if (!(await allow.isVisible())) {
          await opened.page.getByRole("button", { name: /^Run ls/ }).click();
        }
        await expect(allow).toBeVisible();
        await shot(opened.page, `inbox-permission-${theme}-desktop`);
      } finally {
        await opened.close();
      }
    }
  });

  test("new chat @chromium-only", async ({ app, browser }) => {
    await putChiefOnFakeAcp(app.url);
    for (const theme of THEMES) {
      const opened = await openApp(browser, app, {
        theme,
        windowSize: "desktop",
        // The greeting follows the clock (JAB-022); 18:30 UTC is "evening",
        // and a fresh context starts the rotation at its first line.
        fixedTime: "2026-06-15T18:30:00Z",
      });
      try {
        await opened.page.getByRole("button", { name: "New chat" }).click();
        await expect(
          opened.page.getByRole("region", { name: "New chat" }),
        ).toBeVisible();
        await expect(
          opened.page.getByRole("heading", {
            name: "Evening, how are things?",
          }),
        ).toBeVisible();
        await expect(
          opened.page.getByRole("button", { name: /Permission mode:/ }),
        ).toBeVisible();
        await expect(
          opened.page.getByRole("button", { name: /GitHub repository/ }),
        ).toHaveCount(0);
        await shot(opened.page, `new-chat-${theme}-desktop`);
      } finally {
        await opened.close();
      }
    }
  });

  test("settings", async ({ app, browser }) => {
    for (const theme of THEMES) {
      const sizes: WindowSize[] = ["desktop", "minimum"];
      for (const windowSize of sizes) {
        const opened = await openApp(browser, app, { theme, windowSize });
        try {
          await settingsButton(opened.page).click();
          await expect(
            opened.page.getByRole("heading", { name: "Settings" }),
          ).toBeVisible();
          await expect(
            opened.page.getByRole("heading", { name: "Appearance" }),
          ).toBeVisible();
          await shot(opened.page, `settings-${theme}-${windowSize}`);
        } finally {
          await opened.close();
        }
      }
    }
  });

  test("schedules @chromium-only", async ({ app, browser }) => {
    await seedSchedule(app.url);
    for (const theme of THEMES) {
      const opened = await openApp(browser, app, {
        theme,
        windowSize: "desktop",
      });
      try {
        await opened.page.getByRole("button", { name: "Schedules" }).click();
        await expect(
          opened.page.getByRole("heading", { name: "Schedules" }),
        ).toBeVisible();
        await expect(opened.page.getByText("Morning triage")).toBeVisible();
        await opened.page
          .getByRole("button", { name: /Morning triage/ })
          .click();
        await expect(
          opened.page.getByRole("button", { name: "Run now" }),
        ).toBeVisible();
        await shot(opened.page, `schedules-${theme}-desktop`);
      } finally {
        await opened.close();
      }
    }
  });

  prVisual("pr workspace @chromium-only", async ({ app, browser }) => {
    for (const theme of THEMES) {
      const opened = await openApp(browser, app, {
        theme,
        windowSize: "desktop",
      });
      try {
        await opened.page
          .getByRole("button", { name: /^Pull requests/ })
          .click();
        await expect(
          opened.page.getByRole("heading", { name: "Pull requests" }),
        ).toBeVisible();
        const signIn = opened.page.getByRole("button", {
          name: "Sign in with GitHub",
        });
        await expect(signIn).toBeVisible();
        await shot(opened.page, `pr-board-${theme}-desktop`);
        await signIn.click();
        await expect(opened.page.getByRole("dialog")).toBeVisible();
        await shotDialog(opened.page, `pr-signin-${theme}-desktop`);
      } finally {
        await opened.close();
      }
    }
  });
});
