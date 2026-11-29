/**
 * Keyboard, focus, Escape, and accessible names (#234).
 *
 * Axe does not prove a modal can be used from the keyboard. These tests do.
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
import { openApp } from "./support/page";
import { rpc } from "./support/rpc";
import { settingsButton } from "./ui";

test.describe("keyboard and focus @keyboard @smoke", () => {
  // JAB-001 / #322 review item 5. Chromium focuses a text field when it
  // selects its contents, which the Rename card does on mount — so the card
  // used to record its own input as "where focus was", and Escape dropped
  // focus on <body>. The row is now carried through explicitly.
  test("Rename from a row's menu returns focus to that row on Escape and Cancel", async ({
    app,
    browser,
  }) => {
    const dir = mkdtempSync(path.join(tmpdir(), "jabot-menu-focus-"));
    const folder = await rpc<FolderView>(app.url, FOLDER_REGISTER, {
      path: dir,
      name: "menu-focus",
    });
    await rpc(app.url, THREAD_OPEN, {
      threadId: "t-menu-focus",
      title: "Focus return",
      cwd: dir,
      harnessId: "fake-acp",
      folderId: folder.folderId,
      useCheckout: true,
    });
    const opened = await openApp(browser, app);
    try {
      const page = opened.page;
      const row = page.getByRole("button", { name: /^Focus return/ });
      await expect(row).toBeVisible({ timeout: 20_000 });

      for (const close of ["Escape", "Cancel"] as const) {
        await row.focus();
        await page.keyboard.press("Shift+F10");
        await expect(page.getByRole("menu")).toBeVisible();
        await page.getByRole("menuitem", { name: /^Rename/ }).click();
        const name = page.getByRole("textbox", { name: "Name" });
        await expect(name).toBeFocused();
        if (close === "Escape") await page.keyboard.press("Escape");
        else await page.getByRole("button", { name: "Cancel" }).click();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(row).toBeFocused();
      }
    } finally {
      await opened.close();
    }
  });

  test("onboarding focuses the name field and Escape skips", async ({
    app,
    browser,
  }) => {
    const opened = await openApp(browser, app, { firstRun: true });
    try {
      const name = opened.page.getByLabel(/Your name/i);
      await expect(name).toBeFocused();
      await expect(name).toHaveAccessibleName(/Your name/i);
      await opened.page.keyboard.press("Escape");
      await expect(settingsButton(opened.page)).toBeVisible();
    } finally {
      await opened.close();
    }
  });

  test("tab order reaches New Chat, Inbox, and Settings", async ({
    app,
    browser,
  }) => {
    const opened = await openApp(browser, app);
    try {
      await opened.page.locator("body").click();
      const seen = new Set<string>();
      for (let i = 0; i < 24; i++) {
        await opened.page.keyboard.press("Tab");
        const name = await opened.page.evaluate(() => {
          const el = document.activeElement;
          if (!(el instanceof HTMLElement)) return "";
          return (
            el.getAttribute("aria-label") ||
            el.textContent?.trim().split("\n")[0] ||
            el.tagName
          );
        });
        if (name) seen.add(name);
      }
      expect([...seen].join(" | ")).toMatch(/New chat/);
      expect([...seen].some((name) => /Notifications/.test(name))).toBeTruthy();
      expect([...seen].some((name) => /Settings/.test(name))).toBeTruthy();

      const settings = settingsButton(opened.page);
      await settings.focus();
      await opened.page.keyboard.press("Shift+Tab");
      await opened.page.keyboard.press("Tab");
      await expect(settings).toBeFocused();
      const focusLook = await settings.evaluate((el) => {
        const visible = el.matches(":focus-visible");
        const style = getComputedStyle(el);
        return {
          visible,
          outline: `${style.outlineStyle} ${style.outlineWidth}`,
          boxShadow: style.boxShadow,
        };
      });
      expect(focusLook.visible).toBeTruthy();
      expect(
        focusLook.outline !== "none 0px" || focusLook.boxShadow !== "none",
      ).toBeTruthy();
    } finally {
      await opened.close();
    }
  });

  test("bot editor traps focus, Escape restores it", async ({
    app,
    browser,
  }) => {
    const opened = await openApp(browser, app);
    try {
      const opener = opened.page.getByRole("button", {
        name: "Customize Chief",
      });
      await expect(opener).toBeVisible();
      await opener.focus();
      await opener.click();

      const dialog = opened.page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAccessibleName(/Customize /);

      await expect
        .poll(async () =>
          dialog.evaluate((root) => root.contains(document.activeElement)),
        )
        .toBeTruthy();

      await opened.page.keyboard.press("Tab");
      const focusedInside = await dialog.evaluate((root) => {
        const active = document.activeElement;
        return Boolean(active && root.contains(active));
      });
      expect(focusedInside).toBeTruthy();

      await opened.page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
    } finally {
      await opened.close();
    }
  });

  test("New Chat harness listbox closes on Escape and restores the trigger", async ({
    app,
    browser,
  }) => {
    const opened = await openApp(browser, app);
    try {
      await opened.page.getByRole("button", { name: "New chat" }).click();
      const trigger = opened.page.getByRole("button", { name: /^Harness:/ });
      await trigger.click();
      const listbox = opened.page.getByRole("listbox");
      await expect(listbox).toBeVisible();
      await expect(listbox).toBeFocused();
      await opened.page.keyboard.press("Escape");
      await expect(listbox).toHaveCount(0);
      await expect(trigger).toBeFocused();
    } finally {
      await opened.close();
    }
  });

  test("Board restores focus and scrolls into view after keyboard column move at 900x600", async ({
    app,
    browser,
  }) => {
    const opened = await openApp(browser, app, { windowSize: "minimum" });
    try {
      const page = opened.page;
      await page.getByRole("button", { name: /^Board/ }).click();
      await expect(page.getByRole("heading", { name: "Board" })).toBeVisible();

      await page.getByRole("button", { name: "New card" }).click();
      await page.getByLabel("Title").fill("Keyboard focus card");
      await page.getByRole("button", { name: "Create card" }).click();

      const select = page.getByLabel("Status for Keyboard focus card");
      await expect(select).toBeVisible();
      await select.focus();
      await expect(select).toBeFocused();

      // Move card across the horizontally scrolling board via keyboard/select
      // to Done and verify focus stays on the moved control (never body) and
      // the control is scrolled into the 900x600 viewport.
      await select.selectOption("done");

      const doneCol = page.getByRole("region", { name: "Done column" });
      const movedSelect = doneCol.getByLabel("Status for Keyboard focus card");
      await expect(movedSelect).toBeFocused();
      await expect(movedSelect).toBeInViewport();
    } finally {
      await opened.close();
    }
  });
});
