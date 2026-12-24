import { type SankeyLink, type SankeyNode, sankey } from "d3-sankey";

// Where the flow chart's nodes and bands are, worked out by d3-sankey: two columns, each node as tall as what goes through
// it, in the order given (never reordered, so a node keeps its place when the figures change).

export interface SankeyNodeDatum {
  readonly id: string;
  /** Which column it is in: what is given out, or what takes it. */
  readonly side: "from" | "to";
}
export interface SankeyLinkDatum {
  readonly source: string;
  readonly target: string;
  readonly value: number;
}
export interface SankeyData {
  readonly nodes: readonly SankeyNodeDatum[];
  readonly links: readonly SankeyLinkDatum[];
}

export interface NodeShape {
  readonly id: string;
  readonly side: "from" | "to";
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
}
export interface LinkShape {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly x0: number;
  readonly x1: number;
  /** The band's middle where it leaves and where it arrives. */
  readonly y0: number;
  readonly y1: number;
  readonly width: number;
}
export interface SankeyShapes {
  readonly nodes: readonly NodeShape[];
  readonly links: readonly LinkShape[];
}

export const linkId = (l: { readonly source: string; readonly target: string }): string => `${l.source}\u0000${l.target}`;

export function sankeyShapes(
  data: SankeyData,
  box: { readonly width: number; readonly height: number; readonly nodeWidth: number; readonly nodePadding: number },
): SankeyShapes {
  type N = SankeyNode<SankeyNodeDatum, { value: number }>;
  type L = SankeyLink<SankeyNodeDatum, { value: number }>;
  const links = data.links.filter((l) => l.value > 0);
  if (links.length === 0 || box.width < 10 || box.height < 10) return { nodes: [], links: [] };
  const graph = sankey<SankeyNodeDatum, { value: number }>()
    .nodeId((n) => n.id)
    .nodeWidth(box.nodeWidth)
    .nodePadding(box.nodePadding)
    // A node nothing goes through keeps its column too, which its bands would otherwise say.
    .nodeAlign((n) => ((n as unknown as SankeyNodeDatum).side === "from" ? 0 : 1))
    .nodeSort(null)
    .iterations(0)
    .extent([
      [0, 0],
      [box.width, box.height],
    ])({ nodes: data.nodes.map((n) => ({ ...n })) as N[], links: links.map((l) => ({ ...l })) as unknown as L[] });
  return {
    nodes: graph.nodes.map((n) => ({ id: n.id, side: n.side, x0: n.x0 ?? 0, x1: n.x1 ?? 0, y0: n.y0 ?? 0, y1: n.y1 ?? 0 })),
    links: graph.links.map((l) => {
      const [source, target] = [l.source as N, l.target as N];
      return {
        id: linkId({ source: source.id, target: target.id }),
        source: source.id,
        target: target.id,
        x0: source.x1 ?? 0,
        x1: target.x0 ?? 0,
        y0: l.y0 ?? 0,
        y1: l.y1 ?? 0,
        width: l.width ?? 0,
      };
    }),
  };
}

/** Part way from one picture to the next (`at` 0 to 1): a band that comes grows where it lands, one that goes closes where
 * it was. */
export function between(from: SankeyShapes, to: SankeyShapes, at: number): SankeyShapes {
  if (at >= 1) return to;
  const mix = (a: number, b: number) => a + (b - a) * at;
  const nodes = new Map(from.nodes.map((n) => [n.id, n]));
  const links = new Map(from.links.map((l) => [l.id, l]));
  const staying = new Set(to.links.map((l) => l.id));
  return {
    nodes: to.nodes.map((n) => {
      const was = nodes.get(n.id);
      return was ? { ...n, x0: mix(was.x0, n.x0), x1: mix(was.x1, n.x1), y0: mix(was.y0, n.y0), y1: mix(was.y1, n.y1) } : n;
    }),
    links: [
      ...to.links.map((l) => {
        const was = links.get(l.id);
        return was
          ? {
              ...l,
              x0: mix(was.x0, l.x0),
              x1: mix(was.x1, l.x1),
              y0: mix(was.y0, l.y0),
              y1: mix(was.y1, l.y1),
              width: mix(was.width, l.width),
            }
          : { ...l, width: l.width * at };
      }),
      ...from.links.filter((l) => !staying.has(l.id)).map((l) => ({ ...l, width: l.width * (1 - at) })),
    ],
  };
}

/** A band as a filled shape, not a thick line: on a phone the bands are as wide as they are long, where a thick line
 * bulges past its nodes. */
export function ribbon(l: LinkShape): string {
  const half = Math.max(0.5, l.width / 2);
  const mid = (l.x0 + l.x1) / 2;
  const n = (v: number) => Math.round(v * 100) / 100;
  const edge = (from: number, to: number) => `C${n(mid)} ${n(from)} ${n(mid)} ${n(to)}`;
  return `M${n(l.x0)} ${n(l.y0 - half)}${edge(l.y0 - half, l.y1 - half)} ${n(l.x1)} ${n(l.y1 - half)}V${n(l.y1 + half)}${edge(l.y1 + half, l.y0 + half)} ${n(l.x0)} ${n(l.y0 + half)}Z`;
}
