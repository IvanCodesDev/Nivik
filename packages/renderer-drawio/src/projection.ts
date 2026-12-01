import type {
  ClassData,
  Diagram,
  DiagramEdge,
  DiagramNode,
  EntityData,
  LineData,
  Point,
  Rect,
  StyleTokens,
} from '@nivik/ir';
import { SEQUENCE_METRICS } from '@nivik/layout';
import { PALETTES } from '@nivik/ui/palettes';
import { deflateSync, strToU8 } from 'fflate';

/** Draw.io reserves 0 and 1. Prefix even numeric IR ids to keep both namespaces disjoint. */
export const nativeId = (id: string) => `nv:${id}`;
export interface Cell {
  id: string;
  parent: string;
  value: string;
  style: string;
  geometry: string;
  vertex?: 1;
  edge?: 1;
  source?: string;
  target?: string;
  previous?: string;
}

export const escapeXml = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\n', '&#10;')
    .replaceAll('\r', '&#13;');

function paint(d: Diagram, style?: StyleTokens): string {
  const c = PALETTES[d.theme.preset === 'mono' ? 'neutral' : (style?.palette ?? 'neutral')];
  const strong = style?.emphasis === 'strong' || d.theme.preset === 'nivik-contrast';
  const stroke = style?.override?.stroke ?? (strong ? c.text : c.stroke);
  const fill = style?.fill === 'none' ? 'none' : (style?.override?.fill ?? c.fill);
  return (
    `html=0;whiteSpace=wrap;fillColor=${fill};strokeColor=${stroke};fontColor=${style?.override?.text ?? c.text};fontSize=${{ s: 14, m: 18, l: 22 }[d.theme.fontScale]};strokeWidth=${strong ? 3 : 2};` +
    (style?.fill === 'translucent' ? 'fillOpacity=50;' : '') +
    (style?.stroke === 'dashed'
      ? 'dashed=1;'
      : style?.stroke === 'dotted'
        ? 'dashed=1;dashPattern=1 3;'
        : '') +
    (d.theme.strokeStyle === 'sketch' ? 'sketch=1;fillStyle=solid;curveFitting=1;jiggle=1;' : '')
  );
}

const box = (r: Rect) =>
  `<mxGeometry x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" as="geometry"/>`;
const point = (p: Point, as?: string) =>
  `<mxPoint x="${p.x}" y="${p.y}"${as ? ` as="${as}"` : ''}/>`;
const bends = (p: Point[]) =>
  p.length ? `<Array as="points">${p.map((v) => point(v)).join('')}</Array>` : '';
const edgeGeometry = (inner: string) =>
  `<mxGeometry relative="1" as="geometry">${inner}</mxGeometry>`;

type Pair = [number, number];
function pathPoints(data: LineData): Pair[] {
  if (data.points) return data.points;
  switch (data.axis) {
    case 'vertical':
      return [
        [50, 0],
        [50, 100],
      ];
    case 'diagonal-up':
      return [
        [0, 100],
        [100, 0],
      ];
    case 'diagonal-down':
      return [
        [0, 0],
        [100, 100],
      ];
    default:
      return [
        [0, 50],
        [100, 50],
      ];
  }
}

/** Custom stencils keep filled silhouettes and open curves as individually editable, resizable shapes. */
function stencil(data: LineData): string {
  const points = [...pathPoints(data)];
  const first = points[0]!;
  const last = points.at(-1)!;
  if (data.closed && first[0] === last[0] && first[1] === last[1]) points.pop();
  const count = points.length;
  const at = (i: number) =>
    points[data.closed ? (i + count) % count : Math.max(0, Math.min(count - 1, i))]!;
  let path = `<move x="${first[0]}" y="${first[1]}"/>`;
  const within = (v: number) => Math.max(0, Math.min(100, v));
  for (let i = 0; i < count - (data.closed ? 0 : 1); i++) {
    const a = at(i - 1),
      b = at(i),
      c = at(i + 1),
      e = at(i + 2);
    if (data.smooth && count > 2) {
      const x1 = within(b[0] + (c[0] - a[0]) / 6),
        y1 = within(b[1] + (c[1] - a[1]) / 6);
      const x2 = within(c[0] - (e[0] - b[0]) / 6),
        y2 = within(c[1] - (e[1] - b[1]) / 6);
      path += `<curve x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" x3="${c[0]}" y3="${c[1]}"/>`;
    } else path += `<line x="${c[0]}" y="${c[1]}"/>`;
  }
  const xml = `<shape w="100" h="100" aspect="variable" strokewidth="inherit"><foreground><path>${path}${data.closed ? '<close/>' : ''}</path>${data.closed ? '<fillstroke/>' : '<stroke/>'}</foreground></shape>`;
  const binary = deflateSync(strToU8(encodeURIComponent(xml)));
  return `shape=stencil(${btoa(String.fromCharCode(...binary))});`;
}

function shape(n: DiagramNode): string {
  switch (n.type) {
    case 'text':
      return 'text;shape=text;fillColor=none;strokeColor=none;align=left;spacing=0;';
    case 'rounded':
      return 'rounded=1;';
    case 'ellipse':
      return 'shape=ellipse;';
    case 'diamond':
      return 'shape=rhombus;';
    case 'cylinder':
      return 'shape=cylinder3;boundedLbl=1;';
    case 'hexagon':
      return 'shape=hexagon;';
    case 'parallelogram':
      return 'shape=parallelogram;';
    case 'note':
      return 'shape=note;';
    case 'entity':
    case 'class':
      return 'align=left;spacingLeft=8;';
    case 'participant':
      return 'rounded=1;';
    case 'state':
      return n.data?.kind === 'choice'
        ? 'shape=rhombus;'
        : n.data?.kind === 'initial' || n.data?.kind === 'final'
          ? 'shape=ellipse;'
          : 'rounded=1;';
    case 'line':
      return stencil((n.data as LineData) ?? {});
    case 'image': {
      const src = String(n.data?.src ?? '');
      if (/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(src))
        return `shape=image;imageAspect=1;image=${src.replace(';base64,', ',')};`;
      if (/^https?:\/\//i.test(src) && !src.includes(';'))
        return `shape=image;imageAspect=1;image=${src};`;
      return '';
    }
    default:
      return '';
  }
}
function nodeLabel(n: DiagramNode): string {
  if (n.type === 'entity')
    return [
      n.label,
      ...(n.data as EntityData).columns.map((c) => [c.name, c.type].filter(Boolean).join(': ')),
    ].join('\n');
  if (n.type === 'class')
    return [n.label, ...(n.data as ClassData).attributes, ...(n.data as ClassData).methods].join(
      '\n',
    );
  return n.label;
}
function edgeStyle(e: DiagramEdge, d: Diagram) {
  const arrow =
    e.type === 'inheritance'
      ? 'block'
      : e.type === 'aggregation' || e.type === 'composition'
        ? 'diamondThin'
        : 'block';
  const filled = e.type === 'inheritance' || e.type === 'aggregation' ? 0 : 1;
  const port = { left: [0, 0.5], right: [1, 0.5], top: [0.5, 0], bottom: [0.5, 1] };
  const side = (s: DiagramEdge['sourceSide'], prefix: string) =>
    s === 'auto' ? '' : `${prefix}X=${port[s][0]};${prefix}Y=${port[s][1]};`;
  return (
    paint(d, e.style) +
    (d.layout.edgeRouting === 'orthogonal' ? 'edgeStyle=orthogonalEdgeStyle;rounded=1;' : '') +
    `startArrow=${e.direction === 'backward' || e.direction === 'both' ? arrow : 'none'};endArrow=${e.direction === 'forward' || e.direction === 'both' ? arrow : 'none'};startFill=${filled};endFill=${filled};labelBackgroundColor=default;` +
    side(e.sourceSide, 'exit') +
    side(e.targetSide, 'entry')
  );
}

export function project(d: Diagram): Cell[] {
  const groups = new Map(d.groups.map((g) => [g.id, g]));
  const participants = new Map(
    d.nodes
      .filter((n) => n.type === 'participant')
      .map((n) => [n.id, (n.position?.y ?? 0) + (n.size?.h ?? 56)]),
  );
  const lifelineEnds = new Map<string, number>();
  for (const e of d.edges) {
    if (e.type !== 'message' || !e.route) continue;
    const bottom = Math.max(...e.route.points.map((p) => p.y));
    for (const id of [e.source, e.target])
      lifelineEnds.set(id, Math.max(bottom, lifelineEnds.get(id) ?? bottom));
  }
  const cells: Cell[] = [];
  // Native group children use coordinates relative to their immediate parent.
  for (const el of [...d.groups, ...d.nodes]) {
    const parent = el.parent ? groups.get(el.parent)?.position : null;
    const r = {
      x: (el.position?.x ?? 0) - (parent?.x ?? 0),
      y: (el.position?.y ?? 0) - (parent?.y ?? 0),
      w: el.size?.w ?? 120,
      h: el.size?.h ?? 56,
    };
    const id = nativeId(el.id);
    const base = { id, parent: el.parent ? nativeId(el.parent) : '1' };
    if (!('type' in el)) {
      cells.push({
        ...base,
        vertex: 1,
        value: el.label ?? '',
        style:
          paint(d, el.style) +
          'container=1;collapsible=0;verticalAlign=top;align=left;spacing=8;rounded=1;fillOpacity=16;',
        geometry: box(r),
      });
      continue;
    }
    const data = el.data as LineData | undefined;
    if (el.type === 'line' && data?.arrow && data.arrow !== 'none' && !data.closed) {
      const p = pathPoints(data).map(([x, y]) => ({
        x: r.x + (x * r.w) / 100,
        y: r.y + (y * r.h) / 100,
      }));
      cells.push({
        ...base,
        edge: 1,
        value: el.label,
        style:
          paint(d, el.style) +
          `curved=${data.smooth ? 1 : 0};endArrow=block;startArrow=${data.arrow === 'both' ? 'block' : 'none'};`,
        geometry: edgeGeometry(
          point(p[0]!, 'sourcePoint') + point(p.at(-1)!, 'targetPoint') + bends(p.slice(1, -1)),
        ),
      });
    } else
      cells.push({
        ...base,
        vertex: 1,
        value: nodeLabel(el),
        style: paint(d, el.style) + shape(el),
        geometry: box(r),
      });
    if (el.type === 'participant') {
      const top = participants.get(el.id) ?? r.y + r.h;
      const height =
        Math.max(0, (lifelineEnds.get(el.id) ?? top + SEQUENCE_METRICS.firstMsgOffset) - top) +
        SEQUENCE_METRICS.lifelineTail;
      cells.push({
        id: id + ':lifeline',
        parent: id,
        edge: 1,
        value: '',
        style:
          paint(d, el.style) +
          'endArrow=none;startArrow=none;dashed=1;selectable=0;movable=0;deletable=0;',
        geometry: edgeGeometry(
          point({ x: r.w / 2, y: r.h }, 'sourcePoint') +
            point({ x: r.w / 2, y: r.h + height }, 'targetPoint'),
        ),
      });
    }
  }
  for (const e of d.edges) {
    let style = edgeStyle(e, d);
    const points = e.route?.points;
    if (e.type === 'message' && points?.length) {
      // Bind to the header, offset down its lifeline to the time of this message.
      style += 'noEdgeStyle=1;edgeStyle=none;';
      for (const [id, p, side] of [
        [e.source, points[0], 'exit'],
        [e.target, points.at(-1), 'entry'],
      ] as const) {
        const headerBottom = participants.get(id);
        if (headerBottom !== undefined && p)
          style += `${side}X=0.5;${side}Y=1;${side}Dy=${p.y - headerBottom};${side}Perimeter=0;`;
      }
    }
    cells.push({
      id: nativeId(e.id),
      parent: '1',
      edge: 1,
      value: e.label ?? '',
      style,
      source: nativeId(e.source),
      target: nativeId(e.target),
      geometry: edgeGeometry(bends(e.route?.points.slice(1, -1) ?? [])),
    });
  }
  const last = new Map<string, string>();
  for (const c of cells) {
    c.previous = last.get(c.parent) ?? '';
    last.set(c.parent, c.id);
  }
  return cells;
}
