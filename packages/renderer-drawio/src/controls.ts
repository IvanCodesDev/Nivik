import type { HighlightInput } from '@nivik/renderer-core';
import { nativeId } from './projection';

interface NativeCell {
  id: string;
}
interface Graph {
  model: { getCell(id: string): NativeCell | undefined };
  view: { getState(cell: NativeCell): object | null };
  getSelectionCells(): NativeCell[];
  setSelectionCells(cells: NativeCell[]): void;
  getSelectionModel(): {
    addListener(name: string, fn: () => void): void;
    removeListener(fn: () => void): void;
  };
  getBoundingBoxFromGeometry(
    cells: NativeCell[],
    includeEdges: boolean,
  ): { x: number; y: number; width: number; height: number } | null;
}
interface Highlight {
  highlight(state: object): void;
  destroy(): void;
}
interface EditorWindow extends Window {
  nivikDrawio?: { editor: { graph: Graph } };
  mxCellHighlight?: new (graph: Graph, color: string, width: number) => Highlight;
}

/** Selection and highlighting stay in the editor view, outside its XML and undo history. */
export function nativeControls(frame: HTMLIFrameElement, onSelect: (ids: string[]) => void) {
  const win = () => frame.contentWindow as EditorWindow | null;
  const graph = () => win()?.nivikDrawio?.editor.graph;
  const cells = (ids: string[]) => ids.flatMap((id) => graph()?.model.getCell(nativeId(id)) ?? []);
  const selection = () =>
    (graph()?.getSelectionCells() ?? []).flatMap((c) =>
      c.id.startsWith('nv:') ? [c.id.slice(3)] : [],
    );
  const changed = () => onSelect(selection());
  let observed: ReturnType<Graph['getSelectionModel']> | undefined;
  let timer: number | undefined;
  let highlights: Highlight[] = [];
  const clear = () => {
    window.clearTimeout(timer);
    for (const h of highlights) h.destroy();
    highlights = [];
  };
  return {
    listen() {
      observed?.removeListener(changed);
      observed = graph()?.getSelectionModel();
      observed?.addListener('change', changed);
    },
    selection,
    select(ids: string[]) {
      graph()?.setSelectionCells(cells(ids));
    },
    bounds(ids: string[]) {
      return graph()?.getBoundingBoxFromGeometry(cells(ids), true);
    },
    highlight({ added, modified }: HighlightInput, ttl: number) {
      clear();
      const g = graph(),
        Marker = win()?.mxCellHighlight;
      if (!g || !Marker) return;
      for (const cell of cells([...added, ...modified])) {
        const state = g.view.getState(cell);
        if (!state) continue;
        const marker = new Marker(g, '#9781df', 2);
        marker.highlight(state);
        highlights.push(marker);
      }
      timer = window.setTimeout(clear, ttl);
    },
    clear,
    destroy() {
      clear();
      observed?.removeListener(changed);
    },
  };
}
