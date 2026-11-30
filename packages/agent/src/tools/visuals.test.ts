import { createDiagram, validateDiagram } from '@nivik/ir';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createDocuments } from './documents';
import { type PlotSchema, plotMarks, SceneSchema, visualActions } from './visuals';

describe('editable visuals', () => {
  it('describes a vertex as a homogeneous two-number array to model providers', () => {
    const schema = z.toJSONSchema(SceneSchema, { target: 'draft-7', io: 'input' });
    const json = JSON.stringify(schema);
    expect(json).not.toContain('"items":[');
    expect(
      SceneSchema.safeParse({
        name: 'hill',
        marks: [
          {
            id: 'hill',
            kind: 'path',
            points: [
              [0, 0],
              [25, 20],
              [45, 0],
            ],
            closed: true,
          },
        ],
      }).success,
    ).toBe(true);
  });

  it('shares one signed scale and removes obsolete marks when a series changes', () => {
    const docs = createDocuments(createDiagram({ id: 'chart', name: 'chart', type: 'generic' }), {
      runId: 'run_test0001',
      now: () => 1,
    });
    const paint = (plot: z.infer<typeof PlotSchema>) => {
      const actions = visualActions(docs.current().staging, plot.title, plotMarks(plot), plot.id);
      expect(docs.applyActions(actions).result.rejected).toEqual([]);
      return docs.current().staging;
    };
    const plot = {
      id: 'sales',
      kind: 'bar' as const,
      title: 'Sales',
      values: [
        { label: 'A', value: 12 },
        { label: 'B', value: 30 },
        { label: 'C', value: -6 },
      ],
    };
    const d = paint(plot);
    const bars = d.nodes.filter((n) => n.id.includes('-mark-'));
    expect(bars[1]!.size!.h / bars[0]!.size!.h).toBeCloseTo(2.5);
    expect(bars[0]!.position!.y + bars[0]!.size!.h).toBeCloseTo(bars[2]!.position!.y);
    const revised = paint({ ...plot, values: [{ label: 'A', value: 0 }] });
    expect(revised.nodes.filter((n) => n.id.includes('-mark-'))).toHaveLength(0);
    expect(validateDiagram(revised).ok).toBe(true);
  });
});
