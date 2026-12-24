import type { PointerEvent } from "react";
import { describe, expect, it } from "vitest";
import { type Finger, sideways } from "./sideways.ts";

const at = (clientX: number, clientY: number, pointerType = "touch", button = 0) =>
  ({ clientX, clientY, pointerType, button }) as PointerEvent<HTMLElement>;

const chart = () => {
  const said: string[] = [];
  const finger: { current: Finger | null } = { current: null };
  const on = sideways<HTMLElement>(finger, {
    onPointerDown: (e) => said.push(`down ${e.clientX},${e.clientY} b${e.button}`),
    onPointerMove: (e) => said.push(`move ${e.clientX}`),
    onPointerUp: () => said.push("up"),
    onPointerCancel: () => said.push("cancel"),
  });
  return { said, on };
};

describe("a finger on a chart", () => {
  it("that scrolls the page is never the chart's", () => {
    const { said, on } = chart();
    on.onPointerDown(at(100, 300));
    on.onPointerMove(at(102, 280));
    on.onPointerMove(at(110, 240));
    on.onPointerCancel(at(110, 240));
    expect(said).toEqual([]);
  });

  it("that goes to the side is, from where it was put down", () => {
    const { said, on } = chart();
    on.onPointerDown(at(100, 300));
    on.onPointerMove(at(104, 301, "touch", -1));
    on.onPointerMove(at(112, 302, "touch", -1));
    on.onPointerMove(at(140, 320, "touch", -1));
    on.onPointerUp(at(140, 320));
    expect(said).toEqual(["down 100,300 b0", "move 112", "move 140", "up"]);
  });

  it("that is lifted where it was put is a press", () => {
    const { said, on } = chart();
    on.onPointerDown(at(100, 300));
    on.onPointerMove(at(101, 301));
    on.onPointerUp(at(101, 301));
    expect(said).toEqual(["down 100,300 b0", "up"]);
  });

  it("taken by the browser after it became the chart's lets the chart go", () => {
    const { said, on } = chart();
    on.onPointerDown(at(100, 300));
    on.onPointerMove(at(120, 300));
    on.onPointerCancel(at(120, 300));
    expect(said).toEqual(["down 100,300 b0", "move 120", "cancel"]);
  });
});

it("a mouse is heard at once", () => {
  const { said, on } = chart();
  on.onPointerDown(at(100, 300, "mouse"));
  on.onPointerMove(at(101, 200, "mouse", -1));
  on.onPointerUp(at(101, 200, "mouse"));
  expect(said).toEqual(["down 100,300 b0", "move 101", "up"]);
});
