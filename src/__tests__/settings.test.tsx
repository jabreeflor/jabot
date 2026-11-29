/**
 * Settings (#26).
 *
 * The pane exists because three decision records parked a preference on a
 * surface that did not exist, and the stuck backstop's threshold ended up as
 * an env var on the host process — which a bundled app gives nobody.
 *
 * What is asserted here is the half a live host cannot check: that the pane
 * shows the host's values, sends only what changed, says the host's own
 * refusal rather than "could not save", and does not draw a control that
 * decides nothing.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { THEME_KEY } from "../theme";
import { HARNESSES } from "../views/mock-host";
import { SettingsView } from "../views/SettingsView";
import type {
  HostTarget,
  PairedDeviceView,
  SettingsView as HostSettings,
} from "../host";

const SETTINGS: HostSettings = {
  idleTimeoutMs: 600_000,
  defaultFoldPolicy: "default",
  idleTimeoutFromEnv: false,
};

function draw(over: Partial<Parameters<typeof SettingsView>[0]> = {}) {
  const props = {
    settings: SETTINGS,
    onSave: vi.fn(async () => SETTINGS),
    devices: null,
    devicesError: null,
    onReloadDevices: vi.fn(),
    onRevokeDevice: vi.fn(async () => undefined),
    ...over,
  };
  render(<SettingsView {...props} />);
  return props;
}

const minutes = () => screen.getByLabelText(/Go quiet after/);

async function openHarnesses() {
  await userEvent.click(
    screen.getByRole("tab", { name: "Harnesses & defaults" }),
  );
}

describe("SettingsView", () => {
  it("declares Copilot capabilities instead of implying resume works", async () => {
    draw({
      harnesses: [
        {
          id: "copilot",
          label: "GitHub Copilot",
          accent: "var(--h-copilot)",
          blurb: "GitHub's coding agent, over ACP",
          capabilities: {
            streaming: true,
            toolEvents: true,
            permissions: true,
            cancel: true,
            resume: false,
            notes: "Resume after the Copilot process exits is not supported.",
          },
        },
      ],
    });
    await openHarnesses();
    expect(
      screen.getByText(
        /Resume after the Copilot process exits is not supported/,
      ),
    ).toBeVisible();
  });

  it("declares Gemini capabilities next to the enable toggle", async () => {
    draw({
      harnesses: [
        {
          id: "gemini",
          label: "Gemini CLI",
          accent: "var(--h-gemini)",
          blurb: "Google's Gemini CLI over its documented ACP mode",
          capabilityNotes:
            "Streams, tools, permissions, cancel, and session/load.",
        },
      ],
    });
    await openHarnesses();
    expect(screen.getByRole("switch", { name: /Gemini CLI/ })).toBeChecked();
    expect(screen.getByText(/session\/load/)).toBeVisible();
  });

  it("enables a missing adapter while retaining other disabled harnesses and install guidance", async () => {
    const props = draw({
      settings: { ...SETTINGS, disabledHarnessIds: ["pi", "custom"] },
      harnesses: [
        {
          id: "pi",
          label: "Pi",
          accent: "red",
          blurb: "Pi agent",
          available: false,
          installHint: "Install Pi adapter",
        },
      ],
    });
    await openHarnesses();
    expect(screen.getByRole("switch", { name: /Pi/ })).not.toBeChecked();
    expect(screen.getByText("Install Pi adapter")).toBeVisible();
    await userEvent.click(screen.getByRole("switch", { name: /Pi/ }));
    expect(props.onSave).toHaveBeenCalledWith({
      disabledHarnessIds: ["custom"],
    });
  });

  it("shows Cursor account-isolation notes on the enable row", async () => {
    draw({
      harnesses: [
        {
          id: "cursor",
          label: "Cursor Agent",
          accent: "var(--h-cursor)",
          blurb:
            "Cursor's coding agent. Permissions stay in JaBot — no --force.",
          capabilities: {
            streaming: true,
            toolEvents: true,
            permissions: true,
            cancel: true,
            resume: false,
            notes:
              "Auth uses this machine's Cursor account or CURSOR_API_KEY — not isolated per bot.",
          },
        },
      ],
    });
    await openHarnesses();
    expect(screen.getByRole("switch", { name: /Cursor Agent/ })).toBeChecked();
    expect(screen.getByText(/not isolated per bot/)).toBeVisible();
  });

  it("shows the host's values, in the units a person thinks in", () => {
    draw();

    // Ten minutes, not six hundred thousand milliseconds.
    expect(minutes()).toHaveValue(10);
    expect(
      screen.getByRole("radio", { name: /Disappear until done/ }),
    ).toBeChecked();
  });

  it("sends the timeout back in milliseconds", async () => {
    const props = draw();

    await userEvent.clear(minutes());
    await userEvent.type(minutes(), "2");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(props.onSave).toHaveBeenCalledWith({ idleTimeoutMs: 120_000 }),
    );
  });

  /** A patch, not the form. The host reads an absent field as "leave it
      alone", so changing the fold default must not resend a timeout the user
      never touched. */
  it("sends only the control that was used", async () => {
    const props = draw();

    await userEvent.click(
      screen.getByRole("radio", { name: /Wait for Inbox/ }),
    );

    await waitFor(() =>
      expect(props.onSave).toHaveBeenCalledWith({
        defaultFoldPolicy: "wait_for_inbox",
      }),
    );
  });

  /**
   * The host refuses out-of-range values rather than clamping them, so its
   * sentence is the useful one. "Could not save" would send somebody looking
   * in the wrong place.
   */
  it("says the host's own refusal", async () => {
    draw({
      onSave: vi.fn(async () => {
        throw new Error(
          "idleTimeoutMs must be between 1000 and 86400000, not 5",
        );
      }),
    });

    await userEvent.clear(minutes());
    await userEvent.type(minutes(), "0");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "must be between 1000 and 86400000",
    );
  });

  it("takes the host's answer as the new state, not what was typed", async () => {
    // The host stored 90s and said so; the field has to show what was stored.
    const devices = {
      devices: null,
      devicesError: null,
      onReloadDevices: vi.fn(),
      onRevokeDevice: vi.fn(async () => undefined),
    };
    const { rerender } = render(
      <SettingsView
        settings={SETTINGS}
        onSave={vi.fn(async () => SETTINGS)}
        {...devices}
      />,
    );
    rerender(
      <SettingsView
        settings={{ ...SETTINGS, idleTimeoutMs: 90_000 }}
        onSave={vi.fn(async () => SETTINGS)}
        {...devices}
      />,
    );

    expect(minutes()).toHaveValue(2);
  });

  /**
   * A control that does nothing and does not say so is worse than a disabled
   * one. Only a test or a developer is ever in this state, and both would
   * rather be told than quietly ignored.
   */
  it("disables the timeout and says why when the environment is in force", () => {
    draw({
      settings: { ...SETTINGS, idleTimeoutMs: 1500, idleTimeoutFromEnv: true },
    });

    expect(minutes()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByText(/JABOT_IDLE_TIMEOUT_MS/)).toBeInTheDocument();
    // And the number shown is the one actually in force, not what is stored.
    expect(minutes()).toHaveValue(0);
  });

  /** `null` is "not asked yet", which a preview build and a unit test both
      are. Drawing zeros would be showing settings nobody chose. Appearance
      is local, so it still paints — it does not need the host. */
  it("waits rather than inventing values before the host answers", () => {
    draw({ settings: null });

    expect(screen.getByText("Asking the host…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByRole("radio", { name: /Dark/ })).toBeChecked();
  });

  /**
   * Appearance is a renderer preference. Switching it must paint the
   * document and remember the choice without asking the host — a theme
   * that waits on settings/set flashes the shipped dark palette.
   */
  it("applies light theme to the document and remembers it", async () => {
    const props = draw();

    expect(screen.getByRole("radio", { name: /Dark/ })).toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: /^Light/ }));

    expect(screen.getByRole("radio", { name: /^Light/ })).toBeChecked();
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(window.localStorage.getItem(THEME_KEY)).toBe("light");
    expect(props.onSave).not.toHaveBeenCalled();
  });

  it("says why when the host will not answer at all", () => {
    draw({ settings: null, error: "store is unavailable" });

    expect(screen.getByRole("alert")).toHaveTextContent("store is unavailable");
    expect(screen.queryByText("Asking the host…")).toBeNull();
  });

  /**
   * Pairing used to be a CODE row under Schedules. It is a fact about this
   * Mac, so it lives here — a tab, not a second heading, because the pane is
   * still Settings.
   */
  it("keeps Devices as a tab, and leaves General selected", () => {
    draw();

    expect(screen.getByRole("tab", { name: "General" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.getByRole("tab", { name: "Devices & remote" }),
    ).toHaveAttribute("aria-selected", "false");
    expect(minutes()).toBeInTheDocument();
    expect(screen.queryByText("This Mac")).toBeNull();
  });

  /**
   * #208: Settings is the place a person looks to replay first-run setup.
   * The control must be named, and choosing it must start the existing
   * re-entry — it does not wipe storage itself.
   */
  it("offers a control that starts the same setup flow again", async () => {
    const onRunSetup = vi.fn();
    draw({ onRunSetup });

    expect(screen.getByRole("heading", { name: "Setup" })).toBeInTheDocument();
    expect(screen.getByText(/same first-run flow again/i)).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Run setup again" }),
    );
    expect(onRunSetup).toHaveBeenCalledTimes(1);
  });

  /** Setup is a renderer action. Waiting on the host would hide the one
      control that still works without it. */
  it("keeps the setup control when the host has not answered", () => {
    draw({ settings: null, onRunSetup: vi.fn() });

    expect(
      screen.getByRole("button", { name: "Run setup again" }),
    ).toBeEnabled();
  });

  it("does not invent a setup control when nobody can start it", () => {
    draw();

    expect(
      screen.queryByRole("button", { name: "Run setup again" }),
    ).toBeNull();
  });

  it("shows the paired list when Devices is selected", async () => {
    const phone: PairedDeviceView = {
      deviceId: "dev-phone",
      name: "Jabree's iPhone",
      role: "approver",
      fingerprint: "ZZZZyyyyXXXXwwwwVVVVuuuuTTTT",
      pairedVia: "qr",
      sas: "1174-6602",
      createdAt: "2026-08-12T18:20:00Z",
      lastSeenAt: "2026-08-29T21:40:00Z",
      local: false,
      connected: false,
    };
    draw({ devices: [phone] });

    await userEvent.click(
      screen.getByRole("tab", { name: "Devices & remote" }),
    );

    expect(
      screen.getByRole("tab", { name: "Devices & remote" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Jabree's iPhone")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Go quiet after/)).toBeNull();
  });
});

/** JAB-022: the greeting is the host's `playfulGreetings`, two clear choices. */
describe("SettingsView, new chat greeting", () => {
  it("shows playful by default and turns it quiet with one click", async () => {
    const props = draw({ settings: { ...SETTINGS, playfulGreetings: true } });

    expect(screen.getByRole("radio", { name: /^Playful/ })).toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: /^Quiet/ }));

    expect(props.onSave).toHaveBeenCalledWith({ playfulGreetings: false });
  });

  it("reflects a quiet preference the host already has", () => {
    draw({ settings: { ...SETTINGS, playfulGreetings: false } });
    expect(screen.getByRole("radio", { name: /^Quiet/ })).toBeChecked();
  });
});

/**
 * JAB-021: per-harness defaults. Only what each harness supports is drawn,
 * and a save sends the whole `harnessDefaults` map the host replaces.
 */
describe("SettingsView, harness defaults", () => {
  const harnesses = HARNESSES.filter((harness) =>
    ["claude", "codex", "agy", "pi"].includes(harness.id),
  );

  it("draws model, effort and permission only where the harness has them", async () => {
    draw({ harnesses });
    await openHarnesses();

    expect(
      screen.getByRole("button", { name: /Default model for Codex/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Default effort for Antigravity/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /Default permission mode for Claude Code/,
      }),
    ).toBeInTheDocument();
    // Pi advertises none of the three, so it says where they come from.
    expect(
      screen.queryByRole("button", { name: /Default model for Pi/ }),
    ).toBeNull();
    expect(screen.getByText(/follow Pi’s own configuration/)).toBeVisible();
  });

  it("offers YOLO only to harnesses that support it", async () => {
    draw({ harnesses });
    await openHarnesses();

    await userEvent.click(
      screen.getByRole("button", {
        name: /Default permission mode for Claude Code/,
      }),
    );
    expect(screen.queryByRole("option", { name: /YOLO/ })).toBeNull();
    expect(screen.getByRole("option", { name: /Accept edits/ })).toBeVisible();
    await userEvent.keyboard("{Escape}");

    await userEvent.click(
      screen.getByRole("button", { name: /Default permission mode for Codex/ }),
    );
    expect(screen.getByRole("option", { name: /YOLO/ })).toBeVisible();
    expect(screen.queryByRole("option", { name: /Accept edits/ })).toBeNull();
  });

  it("saves one harness's default without dropping another's", async () => {
    const props = draw({
      harnesses,
      settings: {
        ...SETTINGS,
        harnessDefaults: { claude: { model: "opus", effort: "low" } },
      },
    });
    await openHarnesses();

    await userEvent.click(
      screen.getByRole("button", { name: /Default effort for Codex/ }),
    );
    await userEvent.click(screen.getByRole("option", { name: "High" }));

    expect(props.onSave).toHaveBeenCalledWith({
      harnessDefaults: {
        claude: { model: "opus", effort: "low" },
        codex: { effort: "high" },
      },
    });
  });

  it("clears a field back to the harness default rather than storing it", async () => {
    const props = draw({
      harnesses,
      settings: {
        ...SETTINGS,
        harnessDefaults: {
          codex: { model: "gpt-6.2-sol", permissionMode: "yolo" },
        },
      },
    });
    await openHarnesses();

    await userEvent.click(
      screen.getByRole("button", { name: /Default model for Codex/ }),
    );
    await userEvent.click(
      screen.getByRole("option", { name: "Harness default" }),
    );
    expect(props.onSave).toHaveBeenLastCalledWith({
      harnessDefaults: { codex: { permissionMode: "yolo" } },
    });
  });

  it("captions a YOLO default with what it allows", async () => {
    draw({
      harnesses,
      settings: {
        ...SETTINGS,
        harnessDefaults: { agy: { permissionMode: "yolo" } },
      },
    });
    await openHarnesses();

    expect(
      screen.getByRole("button", {
        name: /Default permission mode for Antigravity/,
      }),
    ).toHaveTextContent("YOLO");
    expect(screen.getByText(/run commands without asking/)).toBeVisible();
  });

  it("flags a retired saved model and drops it from the next save", async () => {
    const props = draw({
      harnesses,
      settings: {
        ...SETTINGS,
        harnessDefaults: { claude: { model: "claude-retired-1" } },
      },
    });
    await openHarnesses();

    expect(screen.getByText("Retired")).toBeVisible();
    expect(
      screen.getByText(/claude-retired-1 is no longer offered/),
    ).toBeVisible();
    // The control shows what will actually be used, not the dead id.
    expect(
      screen.getByRole("button", { name: /Default model for Claude Code/ }),
    ).toHaveTextContent("Harness default");

    // The host validates every entry, so an unrelated save must not carry
    // the dead model along with it.
    await userEvent.click(
      screen.getByRole("button", { name: /Default effort for Codex/ }),
    );
    await userEvent.click(screen.getByRole("option", { name: "Low" }));
    expect(props.onSave).toHaveBeenCalledWith({
      harnessDefaults: { codex: { effort: "low" } },
    });
  });

  /** Codex review on #321: a custom harness whose catalog file was removed
      left its entry in the saved map, and the host refused every later save
      with `Unknown harness`. The save reconciles against the loaded catalog. */
  it("drops a removed custom harness's default so other edits still save", async () => {
    const props = draw({
      harnesses,
      settings: {
        ...SETTINGS,
        harnessDefaults: {
          "custom-gone": { model: "my-model" },
          claude: { effort: "low" },
        },
      },
    });
    await openHarnesses();

    await userEvent.click(
      screen.getByRole("button", { name: /Default effort for Codex/ }),
    );
    await userEvent.click(screen.getByRole("option", { name: "High" }));
    expect(props.onSave).toHaveBeenCalledWith({
      harnessDefaults: {
        claude: { effort: "low" },
        codex: { effort: "high" },
      },
    });
  });

  /** Codex review on #321: the custom harness is deleted *after* Settings
      loaded its catalog, so the displayed catalog still lists it and the
      first save names it. The host refuses with `Unknown harness`; the pane
      re-reads the catalog, reconciles against it, and retries once. */
  it("refreshes the catalog and retries when a save names a harness that has since gone", async () => {
    const custom = {
      ...harnesses[0],
      id: "my-engine",
      label: "My Engine",
      reserved: false,
    };
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new Error("Unknown harness my-engine"))
      .mockResolvedValue(SETTINGS);
    const onRefreshHarnesses = vi.fn(async () => harnesses);
    draw({
      harnesses: [...harnesses, custom],
      onSave,
      onRefreshHarnesses,
      settings: {
        ...SETTINGS,
        harnessDefaults: { "my-engine": { effort: "low" } },
      },
    });
    await openHarnesses();

    await userEvent.click(
      screen.getByRole("button", { name: /Default effort for Codex/ }),
    );
    await userEvent.click(screen.getByRole("option", { name: "High" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave).toHaveBeenNthCalledWith(1, {
      harnessDefaults: {
        "my-engine": { effort: "low" },
        codex: { effort: "high" },
      },
    });
    expect(onRefreshHarnesses).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenNthCalledWith(2, {
      harnessDefaults: { codex: { effort: "high" } },
    });
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not retry a refusal that is not about a missing harness", async () => {
    const onSave = vi.fn(async () => {
      throw new Error("harnessDefaults.codex.effort: bogus");
    });
    const onRefreshHarnesses = vi.fn(async () => harnesses);
    draw({ harnesses, onSave, onRefreshHarnesses });
    await openHarnesses();

    await userEvent.click(
      screen.getByRole("button", { name: /Default effort for Codex/ }),
    );
    await userEvent.click(screen.getByRole("option", { name: "High" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/bogus/);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onRefreshHarnesses).not.toHaveBeenCalled();
  });

  /** The stand-in catalog has no custom harnesses, so reconciling against it
      would throw their defaults away. Edits wait for the host's list. */
  it("holds default edits until the host's harness catalog lands", async () => {
    draw({ harnesses, harnessCatalogLoaded: false });
    await openHarnesses();

    expect(
      screen.getByRole("button", { name: /Default effort for Codex/ }),
    ).toBeDisabled();
  });

  it("hides the defaults of a harness that is turned off", async () => {
    draw({
      harnesses,
      settings: { ...SETTINGS, disabledHarnessIds: ["codex"] },
    });
    await openHarnesses();

    expect(screen.getByRole("switch", { name: /Codex/ })).not.toBeChecked();
    expect(
      screen.queryByRole("button", { name: /Default model for Codex/ }),
    ).toBeNull();
  });
});

/**
 * JAB-023: Tailscale machines are listed for opt-in. Discovery is not
 * permission: a machine shows in New Chat only once it is switched on here.
 */
describe("SettingsView, remote machines", () => {
  const studio: HostTarget = {
    id: "node-studio",
    label: "studio",
    local: false,
    online: true,
    optedIn: false,
    confirmed: false,
    dns: "studio.tail1234.ts.net",
    ips: ["100.64.0.7"],
  };

  async function openRemote() {
    await userEvent.click(
      screen.getByRole("tab", { name: "Devices & remote" }),
    );
  }

  it("says how to get discovery when Tailscale is not available", async () => {
    draw({ hostTargets: { targets: [], tailscale: "unavailable" } });
    await openRemote();

    expect(screen.getByText(/Install Tailscale and sign in/)).toBeVisible();
    expect(screen.getByText("This Mac")).toBeVisible();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("says so when the tailnet has nobody else on it", async () => {
    draw({ hostTargets: { targets: [], tailscale: "running" } });
    await openRemote();

    expect(
      screen.getByText("No other machines on this tailnet yet."),
    ).toBeVisible();
  });

  it("opts a discovered machine in and reloads the list", async () => {
    const reload = vi.fn();
    const props = draw({
      settings: { ...SETTINGS, optedInHosts: ["node-old"] },
      hostTargets: { targets: [studio], tailscale: "running", reload },
    });
    await openRemote();

    expect(screen.getByText(/studio\.tail1234\.ts\.net/)).toBeVisible();
    await userEvent.click(
      screen.getByRole("switch", { name: "Show studio in New Chat" }),
    );

    expect(props.onSave).toHaveBeenCalledWith({
      optedInHosts: ["node-old", "node-studio"],
    });
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it("forgets a confirmation without opting the machine out", async () => {
    const props = draw({
      settings: {
        ...SETTINGS,
        optedInHosts: ["node-studio"],
        confirmedHosts: ["node-studio"],
      },
      hostTargets: {
        targets: [{ ...studio, optedIn: true, confirmed: true, online: false }],
        tailscale: "running",
      },
    });
    await openRemote();

    expect(screen.getByText("Offline")).toBeVisible();
    expect(screen.getByText(/Confirmed/)).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "Forget confirmation for studio" }),
    );
    expect(props.onSave).toHaveBeenCalledWith({ confirmedHosts: [] });
  });
});
