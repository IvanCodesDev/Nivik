import type { Diagram, Id, Point, Rect } from '@nivik/ir';
import type { ElkNode } from 'elkjs/lib/elk-api';
import { emptyGeometry, type Geometry, roundPoint, roundSize } from '../geometry';
import { straightRoute } from '../routing';

// Bound arrow text sits at the middle vertex in Excalidraw. Preserve ELK's bends and
// subdivide the shorter half until that vertex is at the reserved label position.
function routeWithLabel(points: Point[], center: Point): Point[] {
  let best = Number.POSITIVE_INFINITY;
  let segment = 0;
  let anchor = center;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const fraction = Math.max(
      0,
      Math.min(1, ((center.x - a.x) * dx + (center.y - a.y) * dy) / (dx * dx + dy * dy || 1)),
    );
    const p = { x: a.x + fraction * dx, y: a.y + fraction * dy };
    const distance = Math.hypot(center.x - p.x, center.y - p.y);
    if (distance < best) {
      best = distance;
      anchor = p;
      segment = i;
    }
  }
  const left = points.slice(0, segment);
  const right = points.slice(segment).reverse();
  const extend = (side: Point[]) => {
    const end = side.at(-1);
    if (!end || end.x !== anchor.x || end.y !== anchor.y) side.push(anchor);
  };
  extend(left);
  extend(right);
  if (left.length < 2 || right.length < 2) return points;
  const shorter = left.length < right.length ? left : right;
  const needed = Math.abs(left.length - right.length);
  // Split one segment into equal pieces without changing the route.
  const [a, b] = shorter;
  if (!a || !b) return points;
  for (let i = 1; i <= needed; i++) {
    const t = i / (needed + 1);
    shorter.splice(i, 0, { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
  }
  return [...left, ...right.reverse().slice(1)].map(roundPoint);
}

/**
 * Spec 03 §5.3: ELK child coordinates are relative to their parent and edge sections to the edge's
 * `container`; both become absolute here. Edges without sections (or `straight` routing) get a
 * border-to-border straight route.
 */
export function fromElk(root: ElkNode, d: Diagram, straight: boolean): Geometry {
  const g = emptyGeometry();
  const origins = new Map<string, Point>([[root.id, { x: 0, y: 0 }]]);
  const walk = (parent: ElkNode, origin: Point) => {
    for (const child of parent.children ?? []) {
      const abs = { x: origin.x + (child.x ?? 0), y: origin.y + (child.y ?? 0) };
      g.positions.set(child.id, roundPoint(abs));
      g.sizes.set(child.id, roundSize({ w: child.width ?? 0, h: child.height ?? 0 }));
      origins.set(child.id, abs);
      walk(child, abs);
    }
  };
  walk(root, { x: 0, y: 0 });

  const rectOf = (id: Id): Rect | null => {
    const p = g.positions.get(id);
    const s = g.sizes.get(id);
    return p && s ? { x: p.x, y: p.y, w: s.w, h: s.h } : null;
  };
  const elkEdges = new Map((root.edges ?? []).map((e) => [e.id, e]));
  for (const e of d.edges) {
    const a = rectOf(e.source);
    const b = rectOf(e.target);
    if (!a || !b) continue;
    const elkEdge = elkEdges.get(e.id);
    const section = elkEdge?.sections?.[0];
    if (straight || !elkEdge || !section) {
      if (e.source !== e.target) g.routes.set(e.id, straightRoute(a, b).map(roundPoint));
      continue;
    }
    const origin = origins.get(elkEdge.container ?? root.id) ?? { x: 0, y: 0 };
    const shift = (p: Point): Point => roundPoint({ x: origin.x + p.x, y: origin.y + p.y });
    const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map(shift);
    const label = elkEdge.labels?.[0];
    g.routes.set(
      e.id,
      label?.x !== undefined && label.y !== undefined
        ? routeWithLabel(
            points,
            shift({ x: label.x + (label.width ?? 0) / 2, y: label.y + (label.height ?? 0) / 2 }),
          )
        : points,
    );
  }
  return g;
}
