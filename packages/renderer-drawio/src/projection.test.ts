import { diagram, edge, group, node } from '@nivik/ir/testing';
import { inflateSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { cellChanges, graphXml } from './document';
import { project } from './projection';

describe('draw.io projection', () => {
  it('binds cross-group edges and converts absolute positions to group-local geometry', () => {
    const d = diagram({
      groups: [group('g', 'API', { position: { x: 100, y: 70 } })],
      nodes: [
        node('1', 'A & B < C', { parent: 'g', position: { x: 112, y: 96 } }),
        node('db', 'DB', { type: 'cylinder' }),
      ],
      edges: [
        edge('link', '1', 'db', { sourceSide: 'right', targetSide: 'left', direction: 'both' }),
      ],
    });
    const cells = project(d);
    expect(cells.find((c) => c.id === 'nv:1')).toMatchObject({
      parent: 'nv:g',
      geometry: expect.stringContaining('x="12" y="26"'),
    });
    expect(cells.at(-1)).toMatchObject({
      source: 'nv:1',
      target: 'nv:db',
      style: expect.stringContaining('exitX=1;exitY=0.5;entryX=0;entryY=0.5;'),
    });
    expect(graphXml(cells)).toContain('A &amp; B &lt; C');
    const edited = structuredClone(d);
    edited.nodes[0]!.label = 'changed';
    expect(cellChanges(cells, project(edited))).toEqual({
      i: [],
      r: [],
      u: { 'nv:1': { value: 'changed' } },
    });
  });
  it('preserves an illustration silhouette and a chart line as different native stencils', () => {
    const d = diagram({
      nodes: [true, false].map((closed, i) =>
        node(`path${i}`, '', {
          type: 'line',
          data: {
            points: [
              [0, 100],
              [35, 0],
              [100, 100],
            ],
            closed,
            smooth: true,
          },
          style: { override: { fill: '#dd00aa' } },
        }),
      ),
    });
    const cells = project(d);
    const xml = cells.map((c) => {
      const encoded = /stencil\(([^)]+)\)/.exec(c.style)?.[1];
      if (!encoded) throw new Error('no draw.io stencil');
      return decodeURIComponent(
        strFromU8(inflateSync(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)))),
      );
    });
    expect(xml[0]).toContain('<curve ');
    expect(xml[0]).toContain('<close/></path><fillstroke/>');
    expect(cells[0]?.style).toContain('fillColor=#dd00aa');
    expect(xml[1]).toContain('</path><stroke/>');
  });
});
