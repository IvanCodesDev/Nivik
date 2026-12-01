import { type Action, type ChangeSet, type Diagram, newChangeSetId } from '@nivik/ir';
import { inflateSync, strFromU8 } from 'fflate';
import { type Cell, escapeXml, nativeId, project } from './projection';

export const PAGE = 'nivik';
export interface DrawioState {
  xml: string;
  baseline: string;
}
export function cellXml({ geometry, previous: _previous, ...attributes }: Cell) {
  const attrs = Object.entries(attributes)
    .map(([k, v]) => `${k}="${escapeXml(String(v))}"`)
    .join(' ');
  return `<mxCell ${attrs}>${geometry}</mxCell>`;
}
export function graphXml(cells: Cell[]) {
  return `<mxGraphModel grid="0" page="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells.map(cellXml).join('')}</root></mxGraphModel>`;
}
export const asFile = (xml: string, name: string) =>
  xml.trimStart().startsWith('<mxfile')
    ? xml
    : `<mxfile><diagram id="${PAGE}" name="${escapeXml(name)}">${xml}</diagram></mxfile>`;
export function rootOf(xml: string) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const page =
    doc.documentElement.tagName === 'mxfile'
      ? Array.from(doc.getElementsByTagName('diagram')).find((p) => p.getAttribute('id') === PAGE)
      : null;
  if (page && !page.firstElementChild && page.textContent) {
    const bytes = Uint8Array.from(atob(page.textContent), (c) => c.charCodeAt(0));
    const modelXml = decodeURIComponent(strFromU8(inflateSync(bytes)));
    const modelDoc = new DOMParser().parseFromString(modelXml, 'application/xml');
    page.replaceChildren(doc.importNode(modelDoc.documentElement, true));
  }
  const model = (page ?? doc).getElementsByTagName('mxGraphModel')[0];
  const root = model?.getElementsByTagName('root')[0];
  if (!root || doc.getElementsByTagName('parsererror').length)
    throw new Error('Invalid draw.io document');
  return root;
}
function entries(root: Element) {
  return new Map(Array.from(root.children, (el) => [el.getAttribute('id') ?? '', el]));
}
function cellOf(el: Element) {
  return el.tagName === 'mxCell' ? el : el.getElementsByTagName('mxCell')[0];
}

type Changes = { i: Cell[]; u: Record<string, Partial<Cell>>; r: string[] };
export function cellChanges(before: Cell[], after: Cell[]): Changes {
  const prev = new Map(before.map((c) => [c.id, c]));
  const i: Cell[] = [],
    u: Changes['u'] = Object.create(null);
  for (const c of after) {
    const old = prev.get(c.id);
    if (!old || old.vertex !== c.vertex) {
      i.push(c);
      // Native patch cannot toggle the vertex/edge flag in place.
      continue;
    }
    prev.delete(c.id);
    const fields: Partial<Cell> = {};
    for (const key of [
      'value',
      'style',
      'geometry',
      'parent',
      'source',
      'target',
      'previous',
    ] as const)
      if (old[key] !== c[key]) fields[key] = c[key] ?? '';
    if (Object.keys(fields).length) u[c.id] = fields;
  }
  return { i, u, r: [...prev.keys()] };
}
export function restore(d: Diagram, cells: Cell[]) {
  const saved = d.renderer.state.drawio as Partial<DrawioState> | null;
  if (typeof saved?.xml !== 'string' || typeof saved.baseline !== 'string') return graphXml(cells);
  const native = rootOf(saved.xml),
    previous = entries(rootOf(saved.baseline)),
    current = entries(rootOf(graphXml(cells)));
  const existing = entries(native);
  // Reapply IR fields changed since the autosave. Native-only cells, formatting and layers
  // remain in their original document, including when another renderer edited the diagram.
  for (const id of previous.keys()) if (!current.has(id)) existing.get(id)?.remove();
  for (const [id, next] of current) {
    if (!id.startsWith('nv:')) continue;
    const old = previous.get(id),
      entry = existing.get(id);
    if (!entry) {
      native.appendChild(native.ownerDocument.importNode(next, true));
      continue;
    }
    if (!old) continue;
    const cell = cellOf(entry);
    if (!cell) continue;
    for (const key of ['value', 'style', 'parent', 'source', 'target', 'edge', 'vertex']) {
      const v = next.getAttribute(key);
      if (v === old.getAttribute(key)) continue;
      const label = key === 'value' && entry !== cell;
      const target = label ? entry : cell,
        attr = label ? 'label' : key;
      if (v === null) target.removeAttribute(attr);
      else target.setAttribute(attr, v);
    }
    const geo = next.firstElementChild;
    if (geo && !geo.isEqualNode(old.firstElementChild)) {
      cell.querySelector('mxGeometry')?.remove();
      cell.appendChild(native.ownerDocument.importNode(geo, true));
    }
  }
  return new XMLSerializer().serializeToString(native.ownerDocument.documentElement);
}

function plainLabel(value: string, rich: boolean) {
  if (!rich) return value;
  const html = new DOMParser().parseFromString(
    `<root>${value.replace(/<br\s*\/?>/gi, '\n').replace(/<\/div>/gi, '\n')}</root>`,
    'text/html',
  );
  return html.body.textContent?.trimEnd() ?? '';
}
/** Only consume cells changed by the editor. A late autosave must never delete a concurrent AI addition. */
export function userChanges(
  d: Diagram,
  root: Element,
  changed: Record<string, Record<string, unknown>>,
  removed: string[],
): ChangeSet | null {
  const native = entries(root),
    actions: Action[] = [];
  const deletedNodes = new Set(
    d.nodes.filter((n) => removed.includes(nativeId(n.id))).map((n) => n.id),
  );
  for (const n of d.nodes) if (deletedNodes.has(n.id)) actions.push({ op: 'deleteNode', id: n.id });
  const groups = new Map(d.groups.map((g) => [nativeId(g.id), g]));
  const absolute = (id: string) => {
    let x = 0,
      y = 0;
    const seen = new Set<string>();
    while (!seen.has(id)) {
      seen.add(id);
      const el = native.get(id),
        cell = el && cellOf(el);
      if (!cell) break;
      const g = cell.querySelector('mxGeometry');
      x += Number(g?.getAttribute('x'));
      y += Number(g?.getAttribute('y'));
      id = cell.getAttribute('parent') ?? '';
    }
    return { x, y };
  };
  for (const e of [...d.nodes, ...d.groups, ...d.edges]) {
    const id = nativeId(e.id);
    if (removed.includes(id)) {
      if ('source' in e && !deletedNodes.has(e.source) && !deletedNodes.has(e.target))
        actions.push({ op: 'deleteEdge', id: e.id });
      if (!('type' in e)) actions.push({ op: 'deleteGroup', id: e.id, mode: 'ungroup' });
      continue;
    }
    const delta = changed[id],
      entry = native.get(id),
      cell = entry && cellOf(entry);
    if (!delta || !entry || !cell) continue;
    if ('value' in delta || 'xmlValue' in delta) {
      const raw = entry.getAttribute('label') ?? cell.getAttribute('value') ?? '';
      let label = plainLabel(raw, (cell.getAttribute('style') ?? '').includes('html=1'));
      if ('source' in e)
        actions.push({ op: 'updateEdge', id: e.id, patch: { label: label.slice(0, 120) } });
      else if (!('type' in e))
        actions.push({ op: 'updateGroup', id: e.id, patch: { label: label.slice(0, 120) } });
      else {
        if (e.type === 'entity' || e.type === 'class') label = label.split('\n')[0]!;
        actions.push({ op: 'updateNode', id: e.id, patch: { label: label.slice(0, 200) } });
      }
    }
    if ('parent' in delta && 'parent' in e) {
      const parent = groups.get(cell.getAttribute('parent') ?? '')?.id ?? null;
      if (e.parent !== parent) actions.push({ op: 'setParent', ids: [e.id], parent });
    }
    if ('source' in e) {
      const source = cell.getAttribute('source'),
        target = cell.getAttribute('target');
      if (
        ('source' in delta || 'target' in delta) &&
        source &&
        target &&
        d.nodes.some((n) => nativeId(n.id) === source) &&
        d.nodes.some((n) => nativeId(n.id) === target)
      )
        actions.push({
          op: 'updateEdge',
          id: e.id,
          patch: { source: source.slice(3), target: target.slice(3) },
        });
    } else if ('type' in e && 'geometry' in delta && cell.getAttribute('vertex') === '1') {
      const p = absolute(id),
        geo = cell.querySelector('mxGeometry');
      const w = Number(geo?.getAttribute('width')),
        h = Number(geo?.getAttribute('height'));
      if (
        Number.isFinite(p.x) &&
        Number.isFinite(p.y) &&
        (e.position?.x !== p.x || e.position?.y !== p.y)
      )
        actions.push({ op: 'moveNode', id: e.id, position: p });
      if (w > 0 && h > 0 && (e.size?.w !== w || e.size?.h !== h))
        actions.push({ op: 'resizeNode', id: e.id, size: { w, h } });
    }
  }
  return actions.length
    ? {
        id: newChangeSetId(),
        diagramId: d.id,
        baseVersion: d.version,
        origin: 'user',
        createdAt: Date.now(),
        actions,
        summary: 'draw.io',
      }
    : null;
}
export const savedState = (xml: string, d: Diagram): DrawioState => ({
  xml,
  baseline: graphXml(project(d)),
});
