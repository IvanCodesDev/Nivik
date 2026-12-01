import type { Diagram } from '@nivik/ir';
import { DefaultMeasurer } from '@nivik/layout';
import type { LiveHooks, LiveSession, MountOptions } from '@nivik/renderer-core';
import release from '../release.json';
import { nativeControls } from './controls';
import {
  asFile,
  cellChanges,
  graphXml,
  PAGE,
  restore,
  rootOf,
  savedState,
  userChanges,
} from './document';
import { project } from './projection';

type Request = Record<string, unknown>;
type Reply = {
  event?: string;
  xml?: string;
  format?: string;
  data?: unknown;
  error?: unknown;
  message?: Request | string;
  patch?: {
    u?: Record<string, { cells?: { u?: Record<string, Record<string, unknown>>; r?: string[] } }>;
  };
  scale?: number;
  modelBounds?: { x: number; y: number; width: number; height: number };
  translate?: { x: number; y: number };
};

export function mountDrawio(
  host: HTMLElement,
  initial: Diagram,
  hooks: LiveHooks,
  opts: MountOptions,
): LiveSession {
  const frame = document.createElement('iframe');
  const controls = nativeControls(frame, (ids) => hooks.onSelectionChange?.(ids));
  const origin = window.location.origin;
  frame.title = 'draw.io';
  frame.referrerPolicy = 'no-referrer';
  const params = new URLSearchParams({
    embed: '1',
    proto: 'json',
    ui: 'min',
    pages: '0',
    spin: '1',
    libraries: '0',
    sidebar: '0',
    format: '0',
    pv: '0',
    noSaveBtn: '1',
    noExitBtn: '1',
    saveAndExit: '0',
    offline: '1',
    stealth: '1',
    lang: opts.locale?.startsWith('zh') ? 'zh' : 'en',
    dark: opts.theme === 'dark' ? '1' : '0',
  });
  frame.src = `/vendor/drawio/${release.version}/index.html?${params}`;
  let diagram = initial,
    projected = project(initial),
    ready = false,
    disposed = false;
  let nativeEmpty = initial.nodes.length + initial.groups.length + initial.edges.length === 0;
  let lastState = initial.renderer.state.drawio;
  let requestId = 0;
  const pending = new Map<
    number,
    { resolve: (reply: Reply) => void; reject: (err: Error) => void; timer: number }
  >();
  const post = (data: Request) => frame.contentWindow?.postMessage(JSON.stringify(data), origin);
  const fit = () => post({ action: 'fit', border: 32, maxScale: 1 });
  // The floating composer covers the bottom of the editor. Include that space in the
  // diagram-coordinate view box, then let draw.io center it using its actual graph bounds.
  const frameContent = (bounds: NonNullable<Reply['modelBounds']>) => {
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const width = Math.max(1, frame.clientWidth - 80);
    const height = Math.max(1, frame.clientHeight - 215);
    const zoom = Math.min(1, width / bounds.width, height / bounds.height);
    const viewWidth = Math.max(bounds.width, width / zoom);
    const viewHeight = Math.max(bounds.height, height / zoom);
    post({
      action: 'viewbox',
      viewbox: {
        x: bounds.x - (viewWidth - bounds.width) / 2,
        y: bounds.y - (viewHeight - bounds.height) / 2 - 16 / zoom,
        width: viewWidth,
        height: viewHeight + 145 / zoom,
        border: 24,
      },
    });
  };
  const updateEmpty = (empty: boolean) => {
    nativeEmpty = empty;
    hooks.onEmptyChange?.(empty);
  };
  const load = () => {
    ready = false;
    projected = project(diagram);
    let xml: string;
    try {
      xml = restore(
        {
          ...diagram,
          renderer: {
            ...diagram.renderer,
            state: { ...diagram.renderer.state, drawio: lastState },
          },
        },
        projected,
      );
    } catch (error) {
      xml = graphXml(projected);
      hooks.onWarning?.({
        code: 'W_RESYNC',
        message: opts.locale?.startsWith('zh')
          ? '已从图表数据恢复画布。draw.io 的编辑器快照无法读取。'
          : 'Recovered the canvas from the diagram. The draw.io snapshot could not be read.',
        detail: error,
      });
    }
    updateEmpty(rootOf(xml).children.length <= 2);
    post({
      action: 'load',
      xml: asFile(xml, diagram.name),
      autosave: 1,
      diffSync: true,
      zoomEvents: true,
      fit: 1,
    });
  };
  const sync = (next: Diagram) => {
    diagram = next;
    if (!ready) return;
    const cells = project(next),
      changes = cellChanges(projected, cells);
    projected = cells;
    if (changes.i.length || changes.r.length || Object.keys(changes.u).length) {
      post({ action: 'patch', patch: { u: { [PAGE]: { cells: changes } } } });
      if (nativeEmpty && cells.length) {
        updateEmpty(false);
        fit();
      } else if (!cells.length && changes.r.length) {
        // Annotations may still be present; read their actual count from the editor.
        void request({ action: 'export', format: 'json' })
          .then((reply) => {
            const data = reply.data as { pages?: { cells?: unknown[] }[] } | undefined;
            if (!disposed && !projected.length) updateEmpty(!data?.pages?.[0]?.cells?.length);
          })
          .catch(() => {});
      }
    }
  };
  function request(data: Request): Promise<Reply> {
    if (!ready || disposed) return Promise.reject(new Error('draw.io is not ready'));
    const id = ++requestId;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pending.delete(id);
        reject(new Error('draw.io response timed out'));
      }, 15000);
      pending.set(id, { resolve, reject, timer });
      post({ ...data, nivikRequest: id });
    });
  }
  const onMessage = (event: MessageEvent) => {
    if (
      event.origin !== origin ||
      event.source !== frame.contentWindow ||
      typeof event.data !== 'string'
    )
      return;
    try {
      const msg: Reply = JSON.parse(event.data);
      if (!msg || typeof msg !== 'object') return;
      if (msg.event === 'init') {
        load();
        return;
      }
      if (msg.event === 'load') {
        clearTimeout(loadTimer);
        ready = true;
        sync(diagram);
        if (msg.modelBounds) frameContent(msg.modelBounds);
        controls.listen();
        hooks.onReady?.();
      } else if (msg.event === 'fit' && msg.modelBounds) {
        frameContent(msg.modelBounds);
      } else if (msg.event === 'autosave' && typeof msg.xml === 'string') {
        const root = rootOf(msg.xml);
        const changes = msg.patch?.u?.[PAGE]?.cells;
        const cs = changes && userChanges(diagram, root, changes.u ?? {}, changes.r ?? []);
        lastState = savedState(msg.xml, diagram);
        hooks.onRendererStateChange?.(lastState);
        if (cs) hooks.onChange(cs);
        updateEmpty(root.children.length <= 2);
      } else if (msg.event === 'patch' && msg.error) {
        hooks.onError?.(new Error(String(msg.error)));
        load();
      } else if (msg.event === 'export') {
        const sent = typeof msg.message === 'string' ? JSON.parse(msg.message) : msg.message;
        const id = sent?.nivikRequest;
        const req = pending.get(id);
        if (req) {
          clearTimeout(req.timer);
          pending.delete(id);
          req.resolve(msg);
        }
      }
      if (msg.translate && typeof msg.scale === 'number')
        hooks.onViewportChange?.({ ...msg.translate, zoom: msg.scale });
    } catch (error) {
      hooks.onError?.(error instanceof Error ? error : new Error(String(error)));
    }
  };
  const loadTimer = window.setTimeout(() => {
    if (!ready)
      hooks.onError?.(
        new Error(
          opts.locale?.startsWith('zh')
            ? '本地 draw.io 编辑器未完成加载，请刷新画布重试。'
            : 'The local draw.io editor did not finish loading. Reload the canvas to retry.',
        ),
      );
  }, 30000);
  window.addEventListener('message', onMessage);
  host.append(frame);
  frame.inert = !!opts.readOnly;
  return {
    async apply({ diagram: next }) {
      sync(next);
    },
    async replace(next) {
      sync(next);
    },
    async getSelection() {
      return controls.selection();
    },
    async setSelection(ids) {
      controls.select(ids);
    },
    highlight(input, opts) {
      controls.highlight(input, opts.ttlMs);
    },
    clearHighlight: controls.clear,
    async fit(ids) {
      if (!ready) return;
      const bounds = ids?.length ? controls.bounds(ids) : null;
      if (bounds) frameContent(bounds);
      else fit();
    },
    async exportImage({ format, scale, background }) {
      const reply = await request({
        action: 'export',
        format,
        scale,
        background: background ? opts.background : undefined,
      });
      if (typeof reply.data !== 'string' || !reply.data.startsWith('data:image/'))
        throw new Error('Invalid draw.io image');
      return (await fetch(reply.data)).blob();
    },
    measurer: DefaultMeasurer,
    setReadOnly(value) {
      frame.inert = value;
      if (value) frame.blur();
    },
    destroy() {
      disposed = true;
      controls.destroy();
      clearTimeout(loadTimer);
      window.removeEventListener('message', onMessage);
      frame.remove();
      for (const req of pending.values()) {
        clearTimeout(req.timer);
        req.reject(new Error('draw.io editor closed'));
      }
      pending.clear();
    },
  };
}
