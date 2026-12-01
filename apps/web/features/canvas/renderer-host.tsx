'use client';

import '@excalidraw/excalidraw/index.css';
import type { Diagram } from '@nivik/ir';
import type { LiveHooks, LiveSession } from '@nivik/renderer-core';
import { useEffect, useRef } from 'react';
import type { RendererId } from '@/lib/data/integrations';
import styles from './canvas.module.css';

declare global {
  interface Window {
    /** Where Excalidraw loads its fonts from; unset means its default CDN. */
    EXCALIDRAW_ASSET_PATH?: string;
  }
}

export interface RendererHostProps {
  /** Diagram at mount time; later versions reach the canvas through `LiveSession.apply`. */
  initial: Diagram;
  renderer: RendererId;
  theme: 'light' | 'dark';
  locale: string;
  hooks: LiveHooks;
  onSession(session: LiveSession | null): void;
}

/** The page paints `--canvas-bg` while the renderer loads; the renderer must paint the same. */
function backgroundOf(host: HTMLElement): string | undefined {
  const value = getComputedStyle(host).getPropertyValue('--canvas-bg').trim();
  return /^#[0-9a-f]{3,8}$/i.test(value) ? value : undefined;
}

/**
 * Spec 07 §3 `<RendererHost/>`: owns the adapter's DOM host. Mounting is async, so a cleanup that
 * runs before the mount resolves (StrictMode, fast navigation) destroys the session on arrival.
 * The renderer, theme and locale control remounts; other inputs are read through refs so the canvas is never torn
 * down because the parent re-rendered. Switching diagrams is the parent's job (`key={diagram.id}`).
 */
export function RendererHost({
  initial,
  renderer,
  theme,
  locale,
  hooks,
  onSession,
}: RendererHostProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const initialRef = useRef(initial);
  const hooksRef = useRef(hooks);
  const onSessionRef = useRef(onSession);
  initialRef.current = initial;
  hooksRef.current = hooks;
  onSessionRef.current = onSession;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const assetPath = process.env.NEXT_PUBLIC_EXCALIDRAW_ASSET_PATH;
    if (assetPath) window.EXCALIDRAW_ASSET_PATH = assetPath;

    let cancelled = false;
    let session: LiveSession | null = null;
    const forward: LiveHooks = {
      onChange: (cs) => hooksRef.current.onChange(cs),
      onEmptyChange: (empty) => hooksRef.current.onEmptyChange?.(empty),
      onSelectionChange: (ids) => hooksRef.current.onSelectionChange?.(ids),
      onViewportChange: (viewport) => hooksRef.current.onViewportChange?.(viewport),
      onRendererStateChange: (state) => hooksRef.current.onRendererStateChange?.(state),
      onWarning: (warning) => hooksRef.current.onWarning?.(warning),
      onReady: () => hooksRef.current.onReady?.(),
      onError: (error) => hooksRef.current.onError?.(error),
    };
    const background = backgroundOf(host);
    const start = async () => {
      const mount =
        renderer === 'drawio'
          ? (await import('@nivik/renderer-drawio')).mountDrawio
          : (await import('@nivik/renderer-excalidraw')).excalidrawAdapter.mount;
      if (cancelled || !mount) return;
      const mounted = await mount(host, initialRef.current, forward, {
        theme,
        locale,
        ...(background ? { background } : {}),
      });
      if (cancelled) {
        mounted.destroy();
        return;
      }
      session = mounted;
      onSessionRef.current(mounted);
    };
    void start().catch((error: unknown) => {
      if (cancelled) return;
      hooksRef.current.onError?.(error instanceof Error ? error : new Error(String(error)));
    });
    return () => {
      cancelled = true;
      session?.destroy();
      session = null;
      onSessionRef.current(null);
    };
  }, [renderer, theme, locale]);

  return (
    <div
      ref={hostRef}
      className={styles.renderer}
      data-renderer={renderer}
      data-testid="renderer-host"
      data-diagram-id={initial.id}
    />
  );
}
