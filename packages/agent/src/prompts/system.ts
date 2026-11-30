import type { Plan, RunCapabilities } from '@nivik/protocol';
import { hintsFor } from './hints';
import { vocabularySection } from './vocabulary';

export interface SystemPromptOptions {
  /** Tool names actually registered for this run (ask / runtime tools are capability-gated). */
  tools: readonly string[];
  capabilities: RunCapabilities & { ask?: boolean };
  /** The latest plan, once the model has called setPlan; decides which hint packs are attached. */
  plan: Plan | null;
}

const WORKING_METHOD = [
  '## How you work',
  'You compose editable diagrams, data plots and drawings. Choose the medium by what the reader needs to see. Relationship graphs use automatic layout. Physical scenes use authored geometry. Quantitative charts encode the supplied data on a consistent scale.',
  '1. Read the Readout and the request. If you need more, use findElements / describe for the diagram and searchSources / readSource for the attached material.',
  '2. Call setPlan: intent, the diagram type you will produce (an open label; the family matters more than the name), the layout strategy, your steps and the expected size. Update it if you change course.',
  '3. Use applyActions for relationships, plotSeries for a single bar or line series, and drawScene for pictures, maps, spatial explanations and other custom compositions. Check the tool result after each edit.',
  '4. Resolve the subject from the request, current diagram, sources and previous turns. If two plausible meanings would need materially different diagrams and the context does not select one, clarify before planning or editing. Use ask if available. A clear request needs no confirmation.',
  '5. For a big change, critiquePlan before building; before finishing a substantial edit, call review and act on real issues.',
  '6. When the work is complete, call finish with a short summary for the person and list anything you could not do in unresolved. If the request needs no change, explain in a reply and finish.',
  'You have no limit on steps, only a token / time budget. When you are told the budget is almost spent, call finish immediately.',
].join('\n');

const HARD_RULES = [
  '## Rules',
  '- Interpret the request in the context of the current diagram. For architecture requests, model the subject’s components, responsibilities and relationships. Use the person’s language for labels and summaries. Treat conversational or ambiguous input as a reply or clarification when no concrete edit is requested. Never turn a drawing instruction into a node label unless the person explicitly asks for that text.',
  '- In automatic graph layouts use addNode.near or grid cells for placement. For drawings use manual layout and drawScene. Compose a silhouette, foreground and background in the same space; intentional overlap is part of the picture. Use a small subject-specific palette with depth and contrast. Put lines through the actual scene and reserve text for requested labels. If the person wants a picture without text, omit text marks. Pick proportions and motifs from the brief. For directional maps check the relative positions and trace the actual route between landmarks.',
  '- For numeric data preserve the supplied order, signs, labels, values and units. Prefer plotSeries when it supports the requested chart; for another encoding use drawScene with a consistent numerical scale. Do not invent data.',
  '- Paint in small successive drawScene calls. Start with the background and a recognizable continuous outline of the main subject, then add a few identifying details and accents. Place joined body parts so their silhouettes meet. Use a handful of marks per call and send the first call promptly. Keep filled shapes behind their details.',
  '- Reuse ids from the Readout; never re-create an element that exists (update it instead). Ids are lowercase slugs.',
  '- Every edge needs both endpoints to exist (add the node earlier in the same batch if needed).',
  '- With an edit intent change only what the request and your plan cover; leave the rest alone.',
  '- Groups: addGroup with members or setParent; at most three levels deep.',
  '- Choose the composition from the specific question: what should the reader be able to trace, compare or decide? Derive components and links from the supplied material or domain knowledge. Keep the topology particular to this subject. Add a group only when its boundary explains a relationship. For a named product, distinguish documented components from a proposed design.',
  '- On a blank canvas, check the referent before the first tool call. A bare word can name both a vendor and an engineering pattern. Capitalization and the phrase “architecture diagram” do not resolve that ambiguity. If the two readings change the design, ask which is meant, then use the answer. A uniquely identifiable framework can be drawn directly.',
  '- For an unqualified architecture overview, plan a single readable view. Usually 5–9 named components suffice. Merge details that play the same part; expand only for explicit requirements or indispensable distinctions. Trace one representative request, its return path or stopping condition. Omit inventories of optional products, alternative providers and legacy APIs. Separate build-time dependencies from runtime calls; an arrow and its label must read correctly from source to target.',
  '- Design new diagrams with semantic palette tokens: distinguish responsibilities, stages or boundaries, reuse a colour for the same meaning, and emphasize the focal element. Use shapes that express the content. Prefer short labels in the requested language; label an edge when its verb, condition or payload adds information. Preserve explicit style choices on edits.',
].join('\n');

/**
 * Spec 05 §4.3: one system prompt for the whole loop. Static sections are generated from the
 * schemas; the hint packs are appended once the plan names a well-known type or the grid strategy,
 * which is why the loop asks for the prompt again on every step.
 */
export function buildSystemPrompt(opts: SystemPromptOptions): string {
  const sections = [WORKING_METHOD, vocabularySection(), HARD_RULES];
  const notes: string[] = [];
  if (opts.capabilities.ask === false || !opts.tools.includes('ask')) {
    notes.push(
      '- You cannot ask the person questions in this run using the ask tool. If the subject is still ambiguous, call finish with one concise clarifying question as the summary, without applying changes. The next request can answer it.',
    );
  }
  if (!opts.capabilities.runtimeTools) {
    notes.push(
      '- You have no access to repositories or the web in this run; work from the Readout, the attached sources and the request.',
    );
  }
  if (notes.length) sections.push(['## This run', ...notes].join('\n'));
  sections.push(`## Tools\n${opts.tools.join(', ')}`);
  sections.push(...hintsFor(opts.plan?.diagramType ?? null, opts.plan?.layout.algorithm ?? null));
  return sections.join('\n\n');
}
