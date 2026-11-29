#!/usr/bin/env node
// Drive the live renderer and take a picture of it.
//
//   node scripts/dev/shot.mjs --out docs/img/<feature>/after.png [steps…]
//
// The page is the one `scripts/live.sh up` serves (http://127.0.0.1:1420), the
// browser is the Chromium that playwright-core knows about, and the shot is
// taken only after the sidebar's host line reports a live host — a picture
// of "Connecting to host…" is not evidence of anything.
//
// Steps run in order, each one a flag:
//
//   --click <selector>          click it (Playwright selector syntax, so
//                               `text=Inbox`, `role=button[name="Add folder"]`
//                               and CSS all work)
//   --right-click <selector>    right-click it — opens a row's context menu
//   --hover <selector>          move the pointer onto it and leave it there
//   --fill <selector> <text>    type into it (two arguments)
//   --press <key>               a key on the focused element (Enter, Escape…)
//   --wait <selector>           wait until it is visible
//   --wait-text <text>          wait until the page shows this text
//   --sleep <ms>                a fixed pause, when nothing better exists
//   --rpc <json>                POST one JSON-RPC request to /__jabot/rpc
//                               before the page loads (seeding)
//
// Options:
//
//   --out <path>                where the PNG goes (required)
//   --url <url>                 default http://127.0.0.1:1420
//   --viewport <w>x<h>          default 1280x800
//   --full-page                 the whole scrollable page, not the viewport
//   --first-run                 do not seed the onboarding record; show setup
//   --theme light|dark|system   seed jabot.theme before load (default dark)
//   --translucency preview      ?translucency=preview so chrome fills mix
//   --chrome overlay|decorated  ?chrome= so shots can be the Windows frame
//   --desktop light|dark        paint a fake desktop behind the page so a
//                               translucent fill has something to bleed
//   --timeout <ms>              per-step and readiness limit, default 15000
//
// Exit code is 0 only if the shot was written. Anything else prints why.

import { mkdirSync } from "node:fs";
import path from "node:path";

import { chromium } from "playwright-core";

const ONBOARDING_KEY = "jabot.onboarding.v1";
// Mirrors src/theme.ts. Seeded so a screenshot can be the light palette
// without clicking Settings first — each shot is a fresh browser.
const THEME_KEY = "jabot.theme";
// Mirrors tests/support/onboarding.ts: the profile a unit test seeds so <App/>
// renders the shell instead of first-run setup.
const ONBOARDED = {
  version: 1,
  userName: "Jabree Flor",
  harnessId: null,
  skipped: false,
  completedAt: "2026-01-01T00:00:00.000Z",
};

function usage(message) {
  console.error(`shot: ${message}`);
  console.error(
    "usage: node scripts/dev/shot.mjs --out <png> [--url u] [--viewport WxH] [steps…]",
  );
  process.exit(2);
}

function parse(argv) {
  const options = {
    out: null,
    url: process.env.JABOT_LIVE_URL ?? "http://127.0.0.1:1420",
    viewport: { width: 1280, height: 800 },
    fullPage: false,
    firstRun: false,
    theme: null,
    translucency: null,
    chrome: null,
    desktop: null,
    timeout: 15_000,
    rpc: [],
  };
  const steps = [];
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) usage(`${flag} needs a value`);
      return v;
    };
    switch (flag) {
      case "--out":
        options.out = value();
        break;
      case "--url":
        options.url = value();
        break;
      case "--viewport": {
        const m = /^(\d+)x(\d+)$/.exec(value());
        if (!m) usage("--viewport wants WIDTHxHEIGHT");
        options.viewport = { width: Number(m[1]), height: Number(m[2]) };
        break;
      }
      case "--full-page":
        options.fullPage = true;
        break;
      case "--first-run":
        options.firstRun = true;
        break;
      case "--theme": {
        const theme = value();
        if (theme !== "light" && theme !== "dark" && theme !== "system") {
          usage("--theme wants light, dark, or system");
        }
        options.theme = theme;
        break;
      }
      case "--translucency": {
        const mode = value();
        if (mode !== "preview") usage("--translucency wants preview");
        options.translucency = mode;
        break;
      }
      case "--chrome": {
        const chrome = value();
        if (chrome !== "overlay" && chrome !== "decorated") {
          usage("--chrome wants overlay or decorated");
        }
        options.chrome = chrome;
        break;
      }
      case "--desktop": {
        const desktop = value();
        if (desktop !== "light" && desktop !== "dark") {
          usage("--desktop wants light or dark");
        }
        options.desktop = desktop;
        break;
      }
      case "--timeout":
        options.timeout = Number(value());
        break;
      case "--rpc":
        options.rpc.push(value());
        break;
      case "--click":
      case "--right-click":
      case "--hover":
      case "--wait":
      case "--wait-text":
      case "--press":
        steps.push({ kind: flag.slice(2), arg: value() });
        break;
      case "--sleep":
        steps.push({ kind: "sleep", arg: Number(value()) });
        break;
      case "--fill": {
        const selector = value();
        const text = value();
        steps.push({ kind: "fill", selector, text });
        break;
      }
      case "-h":
      case "--help":
        console.log("see the header of scripts/dev/shot.mjs");
        process.exit(0);
      // falls through
      default:
        usage(`unknown flag ${flag}`);
    }
  }
  if (!options.out) usage("--out is required");
  return { options, steps };
}

async function seed(url, requests) {
  for (const body of requests) {
    let request;
    try {
      request = JSON.parse(body);
    } catch {
      usage(`--rpc is not JSON: ${body}`);
    }
    if (request.jsonrpc === undefined) request.jsonrpc = "2.0";
    if (request.id === undefined) request.id = "shot";
    const res = await fetch(new URL("/__jabot/rpc", url), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
    });
    const answer = await res.json();
    if (answer.error) {
      throw new Error(
        `rpc ${request.method}: ${answer.error.message} (${answer.error.code})`,
      );
    }
    console.log(`rpc ${request.method}: ok`);
  }
}

/** A loud, desktop-like field so a 3–4% mix is visible in a PNG. */
function desktopStyle(kind) {
  if (kind === "light") {
    return {
      backgroundColor: "#d7e6ff",
      backgroundImage: [
        "linear-gradient(90deg, rgba(255,72,72,0.38) 0 14px, transparent 14px)",
        "linear-gradient(180deg, rgba(40,120,255,0.28) 0 14px, transparent 14px)",
        "linear-gradient(135deg, #f6e4b8, #c5dcff 55%, #f3c0d4)",
      ].join(","),
      backgroundSize: "56px 56px, 56px 56px, 100% 100%",
    };
  }
  return {
    backgroundColor: "#1a2040",
    backgroundImage: [
      "linear-gradient(90deg, rgba(255,220,70,0.32) 0 14px, transparent 14px)",
      "linear-gradient(180deg, rgba(70,255,210,0.22) 0 14px, transparent 14px)",
      "linear-gradient(135deg, #2a1848, #123050 55%, #0d2820)",
    ].join(","),
    backgroundSize: "56px 56px, 56px 56px, 100% 100%",
  };
}

async function main() {
  const { options, steps } = parse(process.argv.slice(2));

  if (options.translucency === "preview" || options.chrome) {
    const previewed = new URL(options.url);
    if (options.translucency === "preview") {
      previewed.searchParams.set("translucency", "preview");
    }
    if (options.chrome) {
      previewed.searchParams.set("chrome", options.chrome);
    }
    options.url = previewed.toString();
  }

  const status = await fetch(new URL("/__jabot/host", options.url))
    .then((r) => r.json())
    .catch((err) => {
      throw new Error(
        `no dev server at ${options.url} (${err.message}); run scripts/live.sh up`,
      );
    });
  if (!status.running) {
    throw new Error(
      `dev server is up but jabot-hostd is not: ${JSON.stringify(status.exit)} ${status.stderr.join(" | ")}`,
    );
  }

  await seed(options.url, options.rpc);

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: options.viewport,
      deviceScaleFactor: 2,
      colorScheme: options.theme === "light" ? "light" : "dark",
    });
    if (!options.firstRun) {
      await context.addInitScript(
        ([key, profile]) => {
          window.localStorage.setItem(key, JSON.stringify(profile));
        },
        [ONBOARDING_KEY, ONBOARDED],
      );
    }
    if (options.theme) {
      await context.addInitScript(
        ([key, theme]) => {
          window.localStorage.setItem(key, theme);
        },
        [THEME_KEY, options.theme],
      );
    }
    const page = await context.newPage();
    page.setDefaultTimeout(options.timeout);
    const consoleErrors = [];
    page.on("pageerror", (err) => consoleErrors.push(String(err)));

    await page.goto(options.url, { waitUntil: "networkidle" });

    if (!options.firstRun) {
      // A healthy host no longer renders `.host` (the connected subtitle
      // went away). Wait for the shell's Settings control and the absence
      // of the connecting copy, so a screenshot cannot be taken of a
      // renderer that never reached the host.
      await page.waitForFunction(
        () => {
          const connecting = (document.body.innerText || "").includes(
            "Connecting to host…",
          );
          const settings = document.querySelector('[aria-label="Settings"]');
          const failed = document.querySelector(".host.bad");
          return Boolean(settings) && !connecting && !failed;
        },
        undefined,
        { timeout: options.timeout },
      );
      const host = page.locator(".host");
      const hostLine =
        (await host.count()) > 0 ? await host.textContent() : "connected";
      console.log(`host: ${hostLine}`);
    }

    for (const step of steps) {
      switch (step.kind) {
        case "click":
          await page.locator(step.arg).first().click();
          break;
        case "right-click":
          await page.locator(step.arg).first().click({ button: "right" });
          break;
        case "hover":
          await page.locator(step.arg).first().hover();
          break;
        case "fill":
          await page.locator(step.selector).first().fill(step.text);
          break;
        case "press":
          await page.keyboard.press(step.arg);
          break;
        case "wait":
          await page.locator(step.arg).first().waitFor({ state: "visible" });
          break;
        case "wait-text":
          await page.getByText(step.arg).first().waitFor({ state: "visible" });
          break;
        case "sleep":
          await page.waitForTimeout(step.arg);
          break;
        default:
          throw new Error(`unknown step ${step.kind}`);
      }
      console.log(`step ${step.kind}: ok`);
    }

    if (options.desktop) {
      await page.evaluate((style) => {
        const html = document.documentElement;
        html.style.backgroundColor = style.backgroundColor;
        html.style.backgroundImage = style.backgroundImage;
        html.style.backgroundSize = style.backgroundSize;
      }, desktopStyle(options.desktop));
    }

    mkdirSync(path.dirname(options.out), { recursive: true });
    await page.screenshot({ path: options.out, fullPage: options.fullPage });
    console.log(`wrote ${options.out}`);
    if (consoleErrors.length) {
      console.error(`page errors:\n  ${consoleErrors.join("\n  ")}`);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(`shot: ${err.message}`);
  process.exit(1);
});
