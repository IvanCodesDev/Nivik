import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { Diagram, DiagramNode, Id, NodeType, StyleOverride } from '@nivik/ir';
import {
  isNivik,
  type NativeElement,
  type NativeSnapshot,
  type NivikTag,
} from '@nivik/renderer-core';
import { colorsFor } from './palette';

const HEX = /^#[0-9a-f]{6}$/i;

/** Colours the user changed away from the token mapping — only derivable with the IR at hand. */
function overrideFor(
  el: ExcalidrawElement,
  tag: NivikTag | null,
  nodes: ReadonlyMap<Id, DiagramNode> | undefined,
  ir: Diagram | undefined,
): StyleOverride | null | undefined {
  if (!ir || !nodes || !tag || tag.part !== 'main') return undefined;
  const node = nodes.get(tag.id);
  if (!node) return undefined;
  const expected = colorsFor(ir.theme, { ...node.style, override: undefined });
  const override: StyleOverride = {};
  if (node.style?.override?.text) override.text = node.style.override.text;
  if (el.backgroundColor !== expected.backgroundColor && HEX.test(el.backgroundColor)) {
    override.fill = el.backgroundColor.toLowerCase();
  }
  if (el.strokeColor !== expected.strokeColor && HEX.test(el.strokeColor)) {
    override.stroke = el.strokeColor.toLowerCase();
  }
  return Object.keys(override).length > 0 ? override : null;
}

/**
 * Spec 04 §6.4: reduce an Excalidraw scene to the neutral snapshot. Bound text is folded into its
 * container's label; tagged parts (entity columns, lifelines) carry no label so `reconcile` leaves
 * them alone; colour overrides are only derived when the IR is at hand.
 */
export function fromExcalidraw(
  elements: readonly ExcalidrawElement[],
  ir?: Diagram,
): NativeSnapshot {
  const labelByContainer = new Map<string, string>();
  for (const el of elements) {
    if (el.type === 'text' && el.containerId) labelByContainer.set(el.containerId, el.originalText);
  }
  const nodes = ir ? new Map(ir.nodes.map((n) => [n.id, n])) : undefined;
  const out: NativeElement[] = [];
  for (const el of elements) {
    if (el.type === 'selection' || (el.type === 'text' && el.containerId)) continue;
    const tag = isNivik(el.customData) ? el.customData.nivik : null;
    const base = {
      nativeId: el.id,
      nivik: tag,
      deleted: el.isDeleted,
      bounds: { x: el.x, y: el.y, w: el.width, h: el.height },
      frame: el.frameId,
      locked: el.locked,
    };
    const label = labelByContainer.get(el.id);
    const withLabel = label !== undefined ? { label } : {};
    switch (el.type) {
      case 'rectangle':
      case 'ellipse':
      case 'diamond': {
        const shape: NodeType =
          el.type === 'rectangle' ? (el.roundness ? 'rounded' : 'box') : el.type;
        const override = overrideFor(el, tag, nodes, ir);
        out.push({
          ...base,
          kind: 'shape',
          shape,
          ...withLabel,
          ...(override !== undefined ? { override } : {}),
        });
        break;
      }
      case 'text':
        out.push(
          tag && tag.part !== 'main'
            ? { ...base, kind: 'text' }
            : { ...base, kind: 'text', label: el.originalText },
        );
        break;
      case 'arrow':
        out.push({
          ...base,
          kind: 'arrow',
          binding: { start: el.startBinding?.elementId, end: el.endBinding?.elementId },
          ...withLabel,
        });
        break;
      case 'line': {
        const node = tag && nodes?.get(tag.id);
        if (!node || !Array.isArray(node.data?.points) || el.points.length < 2) {
          out.push({ ...base, kind: 'line' });
          break;
        }
        // Native paths are anchored at their first vertex. The document stores the top-left
        // of the bounding box, which can be far from that vertex on a curve or closed shape.
        const xs = el.points.map((p) => p[0]),
          ys = el.points.map((p) => p[1]);
        const left = Math.min(...xs),
          top = Math.min(...ys);
        const w = Math.max(1, Math.max(...xs) - left),
          h = Math.max(1, Math.max(...ys) - top);
        let points: [number, number][] = el.points.map((p) => [
          ((p[0] - left) / w) * 100,
          ((p[1] - top) / h) * 100,
        ]);
        if (
          node.data.closed &&
          points.length > 2 &&
          points[0]![0] === points.at(-1)![0] &&
          points[0]![1] === points.at(-1)![1]
        ) {
          points = points.slice(0, -1);
        }
        out.push({
          ...base,
          kind: 'line',
          bounds: { x: el.x + left, y: el.y + top, w, h },
          points,
        });
        break;
      }
      case 'frame':
      case 'magicframe':
        out.push({ ...base, kind: 'frame', label: el.name ?? '' });
        break;
      case 'image':
        out.push({ ...base, kind: 'image' });
        break;
      case 'freedraw':
        out.push({ ...base, kind: 'freedraw' });
        break;
      default:
        out.push({ ...base, kind: 'other' });
    }
  }
  return { elements: out };
}
