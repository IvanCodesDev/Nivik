import {
  type AgentAction,
  type Diagram,
  HexColorSchema,
  IdSchema,
  type NodeInput,
  type Rect,
} from '@nivik/ir';
import { z } from 'zod';

const coordinate = z.number().min(-16000).max(16000);
const size = z.number().positive().max(16000);
const ink = {
  id: IdSchema,
  fill: HexColorSchema.optional(),
  stroke: HexColorSchema.optional(),
};
const box = { x: coordinate, y: coordinate, w: size, h: size };
const mark = z.discriminatedUnion('kind', [
  z.object({ ...ink, ...box, kind: z.enum(['rect', 'ellipse', 'diamond']) }),
  z.object({
    ...ink,
    kind: z.literal('path'),
    points: z.array(z.array(coordinate).length(2)).min(2).max(128),
    closed: z.boolean().optional(),
    smooth: z.boolean().optional(),
  }),
  z.object({
    ...ink,
    kind: z.literal('text'),
    x: coordinate,
    y: coordinate,
    text: z.string().min(1).max(200),
  }),
]);
type Mark = z.infer<typeof mark>;

export const SceneSchema = z.object({
  name: z.string().min(1).max(120),
  marks: z.array(mark).min(1).max(120),
});

export const PlotSchema = z.object({
  id: IdSchema.max(20).describe('Stable id of this series; reuse when updating it.'),
  kind: z.enum(['bar', 'line']),
  title: z.string().min(1).max(100),
  unit: z.string().max(20).optional(),
  color: HexColorSchema.optional(),
  values: z
    .array(z.object({ label: z.string().min(1).max(40), value: z.number().min(-1e12).max(1e12) }))
    .min(1)
    .max(32),
});

function nodeFor(mark: Mark): NodeInput {
  const stroke = mark.stroke ?? mark.fill;
  const common = {
    id: mark.id,
    label: '',
    parent: null,
    style: {
      fill: mark.fill ? ('solid' as const) : ('none' as const),
      override: { fill: mark.fill, stroke, text: stroke },
    },
  };
  if (mark.kind === 'path') {
    const xs = mark.points.map((p) => p[0]!),
      ys = mark.points.map((p) => p[1]!);
    const x = Math.min(...xs),
      y = Math.min(...ys);
    const bounds: Rect = {
      x,
      y,
      w: Math.max(1, Math.max(...xs) - x),
      h: Math.max(1, Math.max(...ys) - y),
    };
    const points = mark.points.map((p) => [
      ((p[0]! - x) / bounds.w) * 100,
      ((p[1]! - y) / bounds.h) * 100,
    ]);
    return {
      ...common,
      type: 'line',
      bounds,
      data: { points, closed: mark.closed ?? false, smooth: mark.smooth ?? false },
    };
  }
  if (mark.kind === 'text') {
    return {
      ...common,
      type: 'text',
      label: mark.text,
      bounds: { x: mark.x, y: mark.y, w: Math.max(12, [...mark.text].length * 20), h: 25 },
    };
  }
  return {
    ...common,
    type: mark.kind === 'rect' ? 'box' : mark.kind,
    bounds: { x: mark.x, y: mark.y, w: mark.w, h: mark.h },
  };
}

/** Draw into the current document. All marks use the same undo, validation and persistence as graph edits. */
export function visualActions(
  diagram: Diagram,
  name: string,
  marks: Mark[],
  plotId?: string,
): AgentAction[] {
  if (
    diagram.layout.algorithm !== 'manual' &&
    (diagram.nodes.length || diagram.edges.length || diagram.groups.length)
  ) {
    throw new Error(
      'This document already has an automatic layout. Use createDiagram for a separate composition, or explicitly change its layout if the user wants to replace it.',
    );
  }
  const ids = new Set(marks.map((m) => m.id));
  if (ids.size !== marks.length) throw new Error('Give each mark a unique id.');
  const tag = plotId ? 'plot-' + plotId : undefined;
  const nodes = new Map(diagram.nodes.map((n) => [n.id, n]));
  const otherIds = new Set([...diagram.edges, ...diagram.groups].map((el) => el.id));
  const actions: AgentAction[] = [];
  if (diagram.layout.algorithm !== 'manual' || !diagram.nodes.length) {
    actions.push({
      op: 'setDiagram',
      patch: { name, type: plotId ? 'chart' : 'illustration', layout: { algorithm: 'manual' } },
    });
  }
  for (const mark of marks) {
    const node = nodeFor(mark);
    const old = nodes.get(node.id);
    if (otherIds.has(node.id) || (tag && old && !old.semantic?.tags?.includes(tag)))
      throw new Error('Mark id already in use: ' + node.id);
    if (old) {
      actions.push({
        op: 'updateNode',
        id: node.id,
        patch: { type: node.type, label: node.label, bounds: node.bounds, data: node.data ?? null },
      });
      actions.push({
        op: 'setStyle',
        targets: [node.id],
        style: {
          fill: node.style?.fill,
          override: {
            fill: mark.fill ?? null,
            stroke: mark.stroke ?? mark.fill ?? null,
            text: mark.stroke ?? mark.fill ?? null,
          },
        },
      });
    } else {
      if (tag) node.semantic = { tags: [tag] };
      actions.push({ op: 'addNode', node });
    }
  }
  if (tag)
    for (const node of diagram.nodes) {
      if (node.semantic?.tags?.includes(tag) && !ids.has(node.id))
        actions.push({ op: 'deleteNode', id: node.id });
    }
  return actions;
}

/** A single signed scale controls axes, marks and value labels. Plot data never passes through a graph layout. */
export function plotMarks(plot: z.infer<typeof PlotSchema>): Mark[] {
  const { id, values, unit } = plot;
  const ink = '#273044',
    color = plot.color ?? '#486CB5';
  const stride = Math.max(
    86,
    ...values.map((p) => Math.max([...p.label].length * 20, String(p.value).length * 12) + 24),
  );
  const left = 80,
    top = 85,
    height = 240,
    width = values.length * stride;
  const low = Math.min(0, ...values.map((v) => v.value)),
    high = Math.max(0, ...values.map((v) => v.value));
  const y = (value: number) =>
    top + (height * ((high === low ? 1 : high) - value)) / (high - low || 1);
  const zero = y(0);
  const marks: Mark[] = [
    {
      id: id + '-title',
      kind: 'text',
      x: left,
      y: 12,
      text: unit ? plot.title + '（' + unit + '）' : plot.title,
      stroke: ink,
    },
    {
      id: id + '-baseline',
      kind: 'path',
      points: [
        [left, zero],
        [left + width, zero],
      ],
      stroke: '#758197',
    },
    { id: id + '-zero', kind: 'text', x: left - 30, y: zero - 12, text: '0', stroke: ink },
  ];
  const points: [number, number][] = values.map((p, i) => [left + (i + 0.5) * stride, y(p.value)]);
  if (plot.kind === 'line' && points.length > 1)
    marks.push({ id: id + '-series', kind: 'path', points, stroke: color });
  values.forEach(({ label, value }, i) => {
    const [x, py] = points[i]!;
    const barWidth = Math.min(65, stride * 0.58);
    if (plot.kind === 'line')
      marks.push({
        id: id + '-mark-' + i,
        kind: 'ellipse',
        x: x - 4,
        y: py - 4,
        w: 8,
        h: 8,
        fill: color,
      });
    else if (value !== 0)
      marks.push({
        id: id + '-mark-' + i,
        kind: 'rect',
        x: x - barWidth / 2,
        y: Math.min(zero, py),
        w: barWidth,
        h: Math.abs(zero - py),
        fill: color,
      });
    marks.push(
      {
        id: id + '-value-' + i,
        kind: 'text',
        x: x - String(value).length * 5.5,
        y: py + (value < 0 ? 4 : -29),
        text: String(value),
        stroke: ink,
      },
      {
        id: id + '-label-' + i,
        kind: 'text',
        x: x - [...label].length * 8,
        y: top + height + 40,
        text: label,
        stroke: ink,
      },
    );
  });
  return marks;
}
