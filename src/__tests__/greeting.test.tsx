/**
 * JAB-022: the New Chat greeting. Short, follows the clock, rotates per visit
 * and on the spark, and has a quiet form for anyone who wants none of it.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import {
  GREETING_SEQ_KEY,
  Greeting,
  PLAYFUL,
  dayPart,
  greetingFor,
} from "../components/Greeting";

const at = (hour: number) => new Date(2026, 10, 28, hour, 30);

afterEach(() => window.localStorage.clear());

describe("dayPart", () => {
  it("buckets the clock into morning, afternoon, evening and late night", () => {
    expect(dayPart(at(4))).toBe("night");
    expect(dayPart(at(5))).toBe("morning");
    expect(dayPart(at(11))).toBe("morning");
    expect(dayPart(at(12))).toBe("afternoon");
    expect(dayPart(at(16))).toBe("afternoon");
    expect(dayPart(at(17))).toBe("evening");
    expect(dayPart(at(21))).toBe("evening");
    expect(dayPart(at(22))).toBe("night");
  });
});

describe("greetingFor", () => {
  it("rotates through the bucket's lines and wraps", () => {
    const evening = PLAYFUL.evening;
    expect(greetingFor(at(19), true, 0)).toBe(evening[0]);
    expect(greetingFor(at(19), true, 1)).toBe(evening[1]);
    expect(greetingFor(at(19), true, evening.length)).toBe(evening[0]);
  });

  it("never borrows a line from another part of the day", () => {
    for (let seq = 0; seq < 10; seq += 1) {
      expect(PLAYFUL.morning).toContain(greetingFor(at(9), true, seq));
      expect(PLAYFUL.night).toContain(greetingFor(at(1), true, seq));
    }
  });

  it("is a plain hello when quiet, whatever the rotation", () => {
    expect(greetingFor(at(9), false, 3)).toBe("Good morning");
    expect(greetingFor(at(14), false, 3)).toBe("Good afternoon");
    expect(greetingFor(at(19), false, 3)).toBe("Good evening");
    expect(greetingFor(at(2), false, 3)).toBe("Good evening");
  });

  it("keeps every line brief", () => {
    for (const lines of Object.values(PLAYFUL)) {
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(40);
    }
  });
});

describe("Greeting", () => {
  it("advances one line per visit", () => {
    window.localStorage.setItem(GREETING_SEQ_KEY, "2");
    const { unmount } = render(<Greeting playful />);
    expect(window.localStorage.getItem(GREETING_SEQ_KEY)).toBe("3");
    unmount();
    render(<Greeting playful />);
    expect(window.localStorage.getItem(GREETING_SEQ_KEY)).toBe("4");
  });

  it("survives a garbage counter", () => {
    window.localStorage.setItem(GREETING_SEQ_KEY, "not-a-number");
    render(<Greeting playful />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).not.toBe("");
  });

  it("paints the spark in the harness accent", () => {
    render(<Greeting playful accent="rgb(1, 2, 3)" />);
    expect(
      screen.getByRole("button", { name: "Show another greeting" }),
    ).toHaveStyle({ color: "rgb(1, 2, 3)" });
  });

  it("rotates on the spark without touching the visit counter", async () => {
    render(<Greeting playful />);
    const before = window.localStorage.getItem(GREETING_SEQ_KEY);
    const first = screen.getByRole("heading", { level: 1 }).textContent;
    await userEvent.click(
      screen.getByRole("button", { name: "Show another greeting" }),
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).not.toBe(
      first,
    );
    expect(window.localStorage.getItem(GREETING_SEQ_KEY)).toBe(before);
  });
});
