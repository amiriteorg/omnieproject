import { describe, expect, it } from "vitest";
import { between, linkId, ribbon, type SankeyData, sankeyShapes } from "./sankey-layout.ts";

const data: SankeyData = {
  nodes: [
    { id: "a", side: "from" },
    { id: "b", side: "from" },
    { id: "idle", side: "from" },
    { id: "x", side: "to" },
    { id: "y", side: "to" },
    { id: "none", side: "to" },
  ],
  links: [
    { source: "a", target: "x", value: 300 },
    { source: "a", target: "y", value: 100 },
    { source: "b", target: "x", value: 100 },
    { source: "b", target: "none", value: 0 },
  ],
};
const box = { width: 400, height: 300, nodeWidth: 10, nodePadding: 40 };
const shapes = sankeyShapes(data, box);
const node = (id: string) => shapes.nodes.find((n) => n.id === id);
const tall = (id: string) => (node(id)?.y1 ?? 0) - (node(id)?.y0 ?? 0);

describe("sankeyShapes", () => {
  it("draws each node as tall as what goes through it, on one scale", () => {
    expect(tall("a") / tall("b")).toBeCloseTo(4);
    expect(tall("x") / tall("y")).toBeCloseTo(4);
    expect(tall("a")).toBeCloseTo(tall("x"));
  });

  it("keeps every node in its column and its order, one nothing goes through too", () => {
    expect(shapes.nodes.map((n) => [n.id, n.x0])).toEqual([
      ["a", 0],
      ["b", 0],
      ["idle", 0],
      ["x", 390],
      ["y", 390],
      ["none", 390],
    ]);
    for (const side of ["from", "to"]) {
      const own = shapes.nodes.filter((n) => n.side === side);
      for (const [i, n] of own.entries()) if (i > 0) expect(n.y0 - (own[i - 1]?.y1 ?? 0)).toBeGreaterThanOrEqual(39.99);
      expect(own.at(-1)?.y1).toBeLessThanOrEqual(300.01);
    }
    expect(tall("idle")).toBe(0);
  });

  it("keeps each band inside the nodes it joins", () => {
    for (const l of shapes.links) {
      const [s, t] = [node(l.source), node(l.target)];
      expect(l.y0 - l.width / 2).toBeGreaterThanOrEqual((s?.y0 ?? 0) - 0.01);
      expect(l.y0 + l.width / 2).toBeLessThanOrEqual((s?.y1 ?? 0) + 0.01);
      expect(l.y1 - l.width / 2).toBeGreaterThanOrEqual((t?.y0 ?? 0) - 0.01);
      expect(l.y1 + l.width / 2).toBeLessThanOrEqual((t?.y1 ?? 0) + 0.01);
    }
    expect(shapes.links).toHaveLength(3);
  });

  it("draws nothing with nothing to draw, or nowhere to", () => {
    expect(sankeyShapes({ ...data, links: [] }, box)).toEqual({ nodes: [], links: [] });
    expect(sankeyShapes(data, { ...box, width: 0 })).toEqual({ nodes: [], links: [] });
  });
});

describe("between", () => {
  const only = sankeyShapes({ ...data, links: data.links.filter((l) => l.source === "a") }, box);
  it("closes the bands that go, and ends exactly at the next picture", () => {
    const gone = linkId({ source: "b", target: "x" });
    const width = (at: number) => between(shapes, only, at).links.find((l) => l.id === gone)?.width;
    expect(width(0)).toBeCloseTo(shapes.links.find((l) => l.id === gone)?.width ?? 0);
    expect(width(0.5)).toBeLessThan(width(0) ?? 0);
    expect(between(shapes, only, 1)).toBe(only);
  });
});

it("a band is a closed shape, never thinner than a pixel", () => {
  const d = ribbon({ id: "", source: "", target: "", x0: 0, x1: 100, y0: 10, y1: 50, width: 0.1 });
  expect(d).toBe("M0 9.5C50 9.5 50 49.5 100 49.5V50.5C50 50.5 50 10.5 0 10.5Z");
});
