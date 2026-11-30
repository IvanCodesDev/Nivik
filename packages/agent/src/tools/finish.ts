import {
  type AgentAction,
  type ChangeSet,
  type DiagramNode,
  newChangeSetId,
  type Palette,
} from '@nivik/ir';
import type { DoneOutcome, Plan } from '@nivik/protocol';
import { diagramPatchFromPlan } from '../stages/plan-patch';
import type { Documents, StagingDoc } from './documents';

export interface FinishInput {
  summary: string;
  unresolved?: string[];
}

export interface ConvergedDocument {
  doc: StagingDoc;
  changeSet: ChangeSet;
}

export interface Convergence {
  documents: ConvergedDocument[];
  outcome: Extract<DoneOutcome, 'finished' | 'no-changes'>;
}

/** Use the finished graph so groups assigned after addNode have the same colour on first render. */
function colorNewNodes(doc: StagingDoc): AgentAction[] {
  const d = doc.staging;
  if (d.layout.algorithm === 'manual') return doc.accepted;
  const nodes = new Map(d.nodes.map((n) => [n.id, n]));
  const incoming = new Set(d.edges.map((e) => e.target));
  const outgoing = new Set(d.edges.map((e) => e.source));
  const grouped = new Set(d.nodes.map((n) => n.parent)).size > 1;
  const styledGroups = new Set(d.groups.filter((g) => g.style?.palette).map((g) => g.id));
  const roles = new Set(d.nodes.map((n) => n.role)).size > 1;
  const shapes = new Set(d.nodes.map((n) => n.type)).size > 1;
  const category = (n: DiagramNode) => {
    if (n.parent && (grouped || styledGroups.has(n.parent))) return `group/${n.parent}`;
    if (roles && n.role) return `role/${n.role}`;
    if (shapes) return n.type;
    if (!incoming.has(n.id) && outgoing.has(n.id)) return 'source';
    if (incoming.has(n.id) && !outgoing.has(n.id)) return 'destination';
    if (!grouped && !roles && n === d.nodes[0]) return 'focus';
    return n.type;
  };
  const colors = new Map<string, Palette>();
  for (const g of d.groups) if (g.style?.palette) colors.set(`group/${g.id}`, g.style.palette);
  for (const n of d.nodes)
    if (n.style?.palette && !colors.has(category(n))) colors.set(category(n), n.style.palette);
  const accents: Palette[] = ['sky', 'lavender', 'mint', 'sand', 'rose', 'sage', 'coral'];
  const used = new Set(colors.values());
  let next = 0;
  return doc.accepted.map((action) => {
    if (action.op !== 'addNode' || action.node.style?.palette || d.theme.preset === 'mono')
      return action;
    const n = nodes.get(action.node.id);
    if (!n || n.style?.palette) return action;
    const key = category(n);
    let palette = colors.get(key);
    if (!palette) {
      palette =
        accents.find((color) => !used.has(color)) ?? accents[next++ % accents.length] ?? 'sky';
      colors.set(key, palette);
      used.add(palette);
    }
    return { ...action, node: { ...action.node, style: { ...action.node.style, palette } } };
  });
}

/**
 * Spec 05 §4.5: at `finish`, every document whose staging differs from its base yields exactly one
 * change set — the accepted actions, with the plan's type / layout decision prepended for the
 * run's own diagram (code writes what the plan decided; the model is not asked twice).
 */
export function converge(
  documents: Documents,
  plan: Plan | null,
  summary: string,
  opts: { runId: string; now(): number },
): Convergence {
  const out: ConvergedDocument[] = [];
  for (const doc of documents.changed()) {
    const fromPlan: AgentAction[] = [];
    if (doc.created) {
      // The host only knows the created document by id / name (the `document` event); the change
      // set carries its type and layout so a bare new diagram at version 1 rebuilds it faithfully.
      fromPlan.push({
        op: 'setDiagram',
        patch: { type: doc.initial.type, layout: doc.initial.layout },
      });
    } else if (plan) {
      const patch = diagramPatchFromPlan(plan, doc.initial);
      if (patch) fromPlan.push({ op: 'setDiagram', patch });
    }
    const actions = [...fromPlan, ...colorNewNodes(doc)];
    if (actions.length === 0) continue;
    out.push({
      doc,
      changeSet: {
        id: newChangeSetId(),
        diagramId: doc.id,
        baseVersion: doc.initial.version,
        origin: 'ai',
        runId: opts.runId,
        actions,
        summary: summary.slice(0, 300),
        createdAt: opts.now(),
      },
    });
  }
  return { documents: out, outcome: out.length === 0 ? 'no-changes' : 'finished' };
}
