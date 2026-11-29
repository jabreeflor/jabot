/**
 * The `harnessDefaults` map Settings sends. `settings/set` replaces and
 * validates the whole map, so anything the host would now refuse has to be
 * left out or an unrelated edit fails.
 */
import { describe, expect, it } from "vitest";

import { nextHarnessDefaults } from "../components/sessionControls";
import { HARNESSES } from "../views/mock-host";

describe("nextHarnessDefaults", () => {
  it("drops entries for a harness the catalog no longer lists", () => {
    const next = nextHarnessDefaults(
      {
        "custom-gone": { model: "my-model", permissionMode: "default" },
        claude: { model: "opus" },
      },
      HARNESSES,
      "codex",
      { effort: "high" },
    );
    expect(next).toEqual({
      claude: { model: "opus" },
      codex: { effort: "high" },
    });
  });

  it("drops a retired model but keeps the rest of that entry", () => {
    const next = nextHarnessDefaults(
      { claude: { model: "claude-retired-1", effort: "low" } },
      HARNESSES,
      "codex",
      { permissionMode: "auto" },
    );
    expect(next).toEqual({
      claude: { effort: "low" },
      codex: { permissionMode: "auto" },
    });
  });

  it("removes an entry that clears to nothing", () => {
    expect(
      nextHarnessDefaults({ codex: { effort: "high" } }, HARNESSES, "codex", {
        effort: undefined,
      }),
    ).toEqual({});
  });
});
