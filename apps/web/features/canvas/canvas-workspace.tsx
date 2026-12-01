'use client';

import { isId } from '@nivik/ir';
import type { LiveHooks } from '@nivik/renderer-core';
import { Button, IconButton, useToast } from '@nivik/ui';
import { CornersOut, PaperPlaneRight, Question, Sparkle, Stop } from '@phosphor-icons/react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import { type CSSProperties, type FormEvent, useEffect, useRef, useState } from 'react';
import { ChoiceDialog } from '@/components/choice-dialog';
import { TopBar } from '@/components/top-bar';
import { type AgentClient, resolveAgentClient, resolveRuntimeUrl } from '@/lib/agent-client';
import { RENDERERS } from '@/lib/data/integrations';
import { findTemplate } from '@/lib/data/templates';
import { installDebugHook } from '@/lib/debug-hook';
import { useLocale, useT } from '@/lib/i18n/provider';
import { templateCopy } from '@/lib/i18n/template-copy';
import { generationConfig, providerHost, saveGenerationKey } from '@/lib/provider-settings';
import {
  createRunOrchestrator,
  type RunNotice,
  type RunOrchestrator,
} from '@/lib/run-orchestrator';
import { diagramStore, useDiagramStore } from '@/lib/stores/diagram-store';
import { useRendererStore } from '@/lib/stores/renderer-store';
import { useRunStore } from '@/lib/stores/run-store';
import {
  canvasBackgroundVar,
  type KeyStorage,
  type ProviderConfig,
  useSettingsStore,
} from '@/lib/stores/settings-store';
import { useResolvedTheme } from '@/lib/theme/use-resolved-theme';
import styles from './canvas.module.css';
import { ChangeReviewBar } from './change-review-bar';
import { QuestionComposer } from './question-composer';
import { RunStatusPill } from './run-status-pill';
import { SketchHint } from './sketch-hint';

// Excalidraw touches `window` at import time, so the host only ever renders on the client.
const RendererHost = dynamic(() => import('./renderer-host').then((m) => m.RendererHost), {
  ssr: false,
});

interface CanvasWorkspaceProps {
  diagramId: string;
}

/**
 * Canvas Workspace (PRD 5.2, spec 07 §3). Opens the stored diagram, mounts the renderer and wires
 * the composer to the RunOrchestrator: prompt → change set → layout → persisted IR → live canvas.
 * User edits on the canvas come back through the renderer hooks into the same diagram store.
 */
export function CanvasWorkspace({ diagramId }: CanvasWorkspaceProps) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const params = useSearchParams();
  const inputRef = useRef<HTMLInputElement>(null);

  const saved = useSettingsStore((s) => s.saved);
  const settingsReady = useSettingsStore((s) => s.hydrated);
  const activeRun = useRef<{ run: RunOrchestrator; client: AgentClient } | null>(null);
  const [reply, setReply] = useState('');
  const theme = useResolvedTheme(saved.theme);

  const status = useDiagramStore((s) => s.status);
  const loadError = useDiagramStore((s) => s.error);
  const diagram = useDiagramStore((s) => s.diagram);
  const nodeCount = useDiagramStore((s) => s.diagram?.nodes.length ?? 0);
  const latestGroup = useDiagramStore((s) => s.history.undo.at(-1)?.group);
  const session = useRendererStore((s) => s.session);
  const setSession = useRendererStore((s) => s.setSession);
  const setSelection = useRendererStore((s) => s.setSelection);
  const setViewport = useRendererStore((s) => s.setViewport);
  const currentRun = useRunStore((s) => (s.current?.diagramId === diagramId ? s.current : null));
  const review = useRunStore((s) => (s.review?.diagramId === diagramId ? s.review : null));
  const setReview = useRunStore((s) => s.setReview);

  const template = findTemplate(params.get('template'));
  const explicitRenderer = RENDERERS.find(
    (r) => r.id === params.get('renderer')?.toLowerCase(),
  )?.id;
  const renderer = RENDERERS.find(
    (r) => r.id === (explicitRenderer ?? diagram?.renderer.preferred ?? saved.renderer),
  );
  const validId = isId(diagramId);

  // Third-party renderers ship their own canvas chrome (Excalidraw puts a zoom island bottom-left
  // and a help button bottom-right); ours would stack on top of theirs. Only our own engine leaves
  // that row free, so the floating help / fit controls belong to it alone.
  const nativeCanvas = renderer?.id === 'nivik';

  const [prompt, setPrompt] = useState(() => params.get('prompt') ?? '');
  const [keyRequest, setKeyRequest] = useState<{
    provider: ProviderConfig;
    mode: KeyStorage;
  } | null>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (keyRequest) keyInput.current?.focus();
  }, [keyRequest]);
  const [helpOpen, setHelpOpen] = useState(false);
  // Anything the user draws counts, long before it becomes a node — the hint must not sit under it.
  const [canvasEmpty, setCanvasEmpty] = useState(true);

  // The name only seeds a brand-new diagram, so it is read once rather than reloading on change.
  const initialNameRef = useRef(template?.title ?? t.canvas.untitled);
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const tRef = useRef(t);
  tRef.current = t;

  // Open (or create) the stored diagram for this route; leaving the page resets the store.
  useEffect(() => {
    if (!validId || !settingsReady) return;
    diagramStore
      .getState()
      .load(diagramId, {
        name: initialNameRef.current,
        renderer: useSettingsStore.getState().saved.renderer,
        overrideRenderer: explicitRenderer,
      })
      .catch((error: unknown) => {
        toastRef.current(error instanceof Error ? error.message : tRef.current.canvas.failed, {
          tone: 'light',
        });
      });
    return () => diagramStore.getState().reset();
  }, [diagramId, validId, explicitRenderer, settingsReady]);

  const notify = (notice: RunNotice) => {
    if (diagramStore.getState().diagram?.id !== diagramId) return;
    const copy = tRef.current.canvas;
    const show = toastRef.current;
    switch (notice.kind) {
      case 'reply':
        setReply(notice.text);
        break;
      case 'budget-exhausted':
        show([notice.summary, ...notice.unresolved].filter(Boolean).join(' · ') || copy.failed);
        break;
      case 'documents':
        show(notice.documents.map((doc) => doc.name).join(' · '));
        break;
      case 'offline':
        show(copy.offlineLocal, { tone: 'light' });
        break;
      case 'conflict':
        show(copy.conflict(notice.ids.length), { tone: 'light' });
        break;
      case 'error':
        show(copy.agentStopped(notice.message), { tone: 'light' });
        break;
      case 'aborted':
        show(copy.stopped);
        break;
      case 'done':
        show(copy.applied);
        break;
    }
  };
  useEffect(() => () => activeRun.current?.run.abort(), []);

  useEffect(() => installDebugHook(), []);

  useEffect(() => {
    if (params.get('focus') === 'composer' || params.get('prompt')) inputRef.current?.focus();
  }, [params]);

  // Announce the starter template once per workspace visit.
  const announcedRef = useRef<string | null>(null);
  useEffect(() => {
    if (template && announcedRef.current !== template.id) {
      announcedRef.current = template.id;
      toast(t.canvas.templateLoaded(templateCopy(t, template).title), { tone: 'light' });
    }
  }, [template, toast, t]);

  const hooks: LiveHooks = {
    onChange: (cs) => {
      void diagramStore
        .getState()
        .apply(cs)
        .then((outcome) => {
          if (!outcome.ok) toast(t.canvas.applyFailed(outcome.error.message), { tone: 'light' });
        });
    },
    onEmptyChange: setCanvasEmpty,
    onSelectionChange: setSelection,
    onViewportChange: setViewport,
    onRendererStateChange:
      renderer?.id === 'drawio'
        ? (state) => {
            void diagramStore
              .getState()
              .saveDrawioState(diagramId, state)
              .catch((error) => toast(t.canvas.applyFailed(String(error)), { tone: 'light' }));
          }
        : undefined,
    onWarning: (warning) => toast(warning.message, { tone: 'light' }),
    onError: (error) => toast(t.canvas.rendererError(error.message), { tone: 'light' }),
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (activeRun.current || status !== 'ready') return;
    const keyForm = event.currentTarget.elements.namedItem('credential') as HTMLInputElement | null;
    const enteredKey = keyForm?.value.trim();
    const remember =
      (event.currentTarget.elements.namedItem('remember') as HTMLInputElement | null)?.checked ??
      false;
    const text = prompt.trim();
    if (!text) {
      toast(t.canvas.emptyPrompt);
      return;
    }
    const field = inputRef.current;
    try {
      const { settings, keys } = await generationConfig();
      if (!field?.isConnected || activeRun.current) return;
      const provider =
        settings.providers.find((p) => p.id === settings.defaultModel) ?? settings.providers[0];
      const runtimeUrl = resolveRuntimeUrl(settings);
      if (keyForm) {
        if (!keyForm.isConnected) return;
        if (!provider) {
          setKeyRequest(null);
          toast(t.canvas.configureModel);
          return;
        }
        if (
          provider.id !== keyRequest?.provider.id ||
          provider.url !== keyRequest.provider.url ||
          settings.keyStorage !== keyRequest.mode
        ) {
          keyForm.value = '';
          setKeyRequest({ provider, mode: settings.keyStorage });
          return;
        }
        if (!enteredKey) {
          keyForm.value = '';
          keyForm.reportValidity();
          return;
        }
        await saveGenerationKey(provider.id, provider.url, enteredKey, settings, remember);
        keys[provider.id] = enteredKey;
        keyForm.value = '';
        if (!field.isConnected || !keyForm.isConnected || activeRun.current) return;
      }
      if (
        provider &&
        !keys[provider.id] &&
        (!runtimeUrl || settings.providers.some((p) => keys[p.id]))
      ) {
        setKeyRequest({ provider, mode: settings.keyStorage });
        return;
      }
      setKeyRequest(null);
      if (!provider && !runtimeUrl) {
        toast(t.canvas.configureModel);
        return;
      }
      const client = resolveAgentClient(settings, keys);
      const run = createRunOrchestrator({
        diagram: diagramStore,
        run: useRunStore,
        client: () => client,
        canAsk: Boolean(client.answer),
        onNotice: notify,
      });
      setReply('');
      activeRun.current = { run, client };
      try {
        const outcome = await run.start({
          prompt: text,
          renderer: renderer?.id ?? 'excalidraw',
          settings,
        });
        if (outcome.status === 'done') setPrompt('');
      } finally {
        activeRun.current = null;
      }
    } catch (error) {
      toast(t.canvas.agentStopped(error instanceof Error ? error.message : t.canvas.failed));
    }
  };

  const stopRun = () => activeRun.current?.run.abort();

  const acceptReview = () => {
    session?.clearHighlight();
    setReview(null);
  };

  const undoRun = async () => {
    if (!review) return;
    const outcome = await diagramStore.getState().undoGroup(review.runId);
    if (!outcome) toast(t.canvas.undoUnavailable, { tone: 'light' });
    else if (!outcome.ok) toast(t.canvas.applyFailed(outcome.error.message), { tone: 'light' });
    session?.clearHighlight();
    setReview(null);
  };

  // The paper stays light in every theme (the user picked its tint), but a light sheet behind a
  // dark canvas would flash white on load, so a dark canvas uses the page colour instead.
  const canvasStyle = {
    '--canvas-bg':
      theme === 'dark' ? 'var(--nv-page)' : canvasBackgroundVar(saved.canvasBackground),
  } as CSSProperties;

  const running = currentRun !== null;
  const question = currentRun?.questions.find((q) => q.answer === null);

  return (
    <div className={styles.workspace} style={canvasStyle} data-diagram-id={diagramId}>
      {validId && diagram?.id === diagramId && status === 'ready' ? (
        <RendererHost
          key={diagram.id}
          initial={diagram}
          renderer={renderer?.id ?? 'excalidraw'}
          theme={theme}
          locale={locale}
          hooks={hooks}
          onSession={setSession}
        />
      ) : (
        <p className={styles.notice} role="status">
          {!validId
            ? t.canvas.invalidId
            : status === 'error'
              ? t.canvas.applyFailed(loadError ?? t.canvas.failed)
              : t.canvas.loading}
        </p>
      )}

      <TopBar />

      {currentRun && <RunStatusPill run={currentRun} onStop={stopRun} />}

      {renderer?.id !== 'drawio' &&
        status === 'ready' &&
        canvasEmpty &&
        nodeCount === 0 &&
        !running && <SketchHint />}

      <div className={styles.composerWrap}>
        {review && !running && (
          <ChangeReviewBar
            review={review}
            canUndo={latestGroup === review.runId}
            onAccept={acceptReview}
            onUndo={undoRun}
          />
        )}
        {renderer && renderer.id !== 'drawio' && !keyRequest && !question && !reply && (
          <span className={styles.rendererTag}>
            <Image src={renderer.logo} alt="" width={14} height={14} />
            {renderer.name}
          </span>
        )}
        {keyRequest && (
          <form
            className={styles.keyRequest}
            onSubmit={submit}
            key={keyRequest.provider.id + keyRequest.provider.url}
          >
            <label htmlFor="canvas-model-key">
              {t.canvas.modelKey(keyRequest.provider.name || keyRequest.provider.model)}
            </label>
            <small>
              {keyRequest.provider.model} · {providerHost(keyRequest.provider.url)}
            </small>
            <input
              ref={keyInput}
              id="canvas-model-key"
              name="credential"
              type="password"
              required
              autoComplete="off"
              spellCheck={false}
              placeholder="API Key"
            />
            {keyRequest.mode === 'session' ? (
              <label className={styles.rememberKey}>
                <input type="checkbox" name="remember" />
                {t.settings.providerForm.rememberKeys}
              </label>
            ) : (
              <small>{t.canvas.deviceKeyNote}</small>
            )}
            <div className={styles.keyActions}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setKeyRequest(null);
                  inputRef.current?.focus();
                }}
              >
                {t.common.cancel}
              </Button>
              <Button type="submit" variant="primary" size="sm">
                {t.canvas.continueGeneration}
              </Button>
            </div>
          </form>
        )}
        {reply && !running && (
          <p className={styles.agentReply} role="status">
            {reply}
          </p>
        )}
        {question ? (
          <QuestionComposer
            key={question.questionId}
            question={question}
            onAnswer={(text) => activeRun.current?.client.answer?.(question.questionId, text)}
          />
        ) : (
          <form className={styles.composer} aria-busy={running} onSubmit={submit}>
            <span className={styles.mark}>
              {renderer?.id === 'drawio' ? (
                <Image src={renderer.logo} alt="draw.io" width={22} height={22} />
              ) : (
                <Sparkle aria-hidden="true" size={25} weight="fill" />
              )}
            </span>
            <input
              ref={inputRef}
              className={styles.input}
              placeholder={t.canvas.placeholder}
              aria-label={t.canvas.inputLabel}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
            />
            <button
              type={running ? 'button' : 'submit'}
              className={styles.submit}
              aria-label={running ? t.canvas.stopGeneration : t.canvas.submit}
              title={running ? t.canvas.stopGeneration : t.canvas.submit}
              onClick={running ? stopRun : undefined}
              disabled={status !== 'ready'}
            >
              {running ? (
                <Stop size={20} weight="fill" aria-hidden="true" />
              ) : (
                <PaperPlaneRight size={20} weight="fill" aria-hidden="true" />
              )}
            </button>
          </form>
        )}
      </div>

      {nativeCanvas && (
        <Button variant="surface" className={styles.help} onClick={() => setHelpOpen(true)}>
          <Question size={20} aria-hidden="true" />
          <span>{t.common.help}</span>
        </Button>
      )}

      <div className={styles.controls}>
        {nativeCanvas && (
          <IconButton
            variant="surface"
            className={styles.fit}
            aria-label={t.canvas.fitToScreen}
            disabled={!session}
            onClick={() => void session?.fit()}
          >
            <CornersOut size={18} aria-hidden="true" />
          </IconButton>
        )}
      </div>

      <ChoiceDialog
        open={helpOpen}
        onOpenChange={setHelpOpen}
        title={t.canvas.helpTitle}
        description={t.canvas.helpDescription}
      />
    </div>
  );
}
