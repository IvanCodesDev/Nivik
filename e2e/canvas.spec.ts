import { expect, type Page, type Route, test } from '@playwright/test';
import { createDefaultDeps } from '../packages/agent/src/deps';
import { createMockAgent } from '../packages/agent/src/mock/mock-agent';
import { RunRequestSchema } from '../packages/protocol/src';

interface NodeView {
  id: string;
  label: string;
  pinned: boolean;
  position?: { x: number; y: number };
  size?: { w: number; h: number };
}

declare global {
  interface Window {
    /** Installed by `apps/web/lib/debug-hook.ts` when the app runs with NEXT_PUBLIC_NIVIK_E2E=1. */
    __nivik?: {
      diagram(): {
        nodes: NodeView[];
        edges: unknown[];
        renderer: { state: { drawio?: { xml: string } } };
      } | null;
      viewport(): { x: number; y: number; zoom: number };
    };
  }
}

const nodes = (page: Page) =>
  page.evaluate(() => (window.__nivik?.diagram()?.nodes ?? []) as NodeView[]);

const edgeCount = (page: Page) =>
  page.evaluate(() => window.__nivik?.diagram()?.edges.length ?? -1);

/** Centre of a node in page pixels: scene → screen through the renderer's viewport. */
const centerOf = (page: Page, index: number) =>
  page.evaluate((i) => {
    const hook = window.__nivik;
    const node = hook?.diagram()?.nodes[i];
    const viewport = hook?.viewport();
    if (!node?.position || !node.size || !viewport) throw new Error('node not placed yet');
    const host = document.querySelector('[data-testid="renderer-host"]')?.getBoundingClientRect();
    return {
      x: (host?.left ?? 0) + (node.position.x + node.size.w / 2 + viewport.x) * viewport.zoom,
      y: (host?.top ?? 0) + (node.position.y + node.size.h / 2 + viewport.y) * viewport.zoom,
    };
  }, index);

async function useTestRuntime(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      'nivik.settings.v2',
      JSON.stringify({
        version: 0,
        state: { saved: { agentRuntimeUrl: location.origin } },
      }),
    );
  });
}

test('draw.io keeps one editing toolbar and supports native insert and zoom', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/canvas/new?renderer=drawio');
  const editor = page.frameLocator('iframe[title="draw.io"]');
  const toolbar = editor.locator('.geMenubarContainer');
  await expect(editor.locator('.geTabContainer')).toBeHidden();
  await expect(page.getByRole('img', { name: 'draw.io', exact: true })).toBeVisible();
  const zoom = editor.getByTitle('Zoom In (Ctrl +)', { exact: true });
  await zoom.click();
  await expect
    .poll(() => page.evaluate(() => window.__nivik?.viewport().zoom ?? 0))
    .toBeGreaterThan(1);
  await toolbar.getByRole('button', { name: 'Insert', exact: true }).click();
  await editor.getByText('Rectangle', { exact: true }).last().click();
  await expect
    .poll(() => page.evaluate(() => window.__nivik?.diagram()?.renderer.state.drawio?.xml ?? ''))
    .toContain('vertex="1"');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const box = await toolbar.boundingBox();
    const nav = await page.locator('header').boundingBox();
    if (!box || !nav) throw new Error('Missing canvas navigation');
    expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(2);
    expect(box.width).toBeLessThan(width - 20);
    if (width === 390) expect(box.y).toBeGreaterThanOrEqual(nav.y + nav.height);
    else expect(box.y + box.height).toBeLessThanOrEqual(nav.y + nav.height);
  }
  await toolbar.getByTitle('Shapes', { exact: true }).click();
  await editor
    .locator('.geSidebarFooter')
    .getByRole('button', { name: /More Shapes/ })
    .click();
  await expect(editor.locator('.geDialog:visible')).toBeVisible();
});

test('draw.io opens side windows below navigation and inserts a table from the picker', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/canvas/new?renderer=drawio');
  const editor = page.frameLocator('iframe[title="draw.io"]');
  const toolbar = editor.locator('.geMenubarContainer');
  const header = await page.locator('header').boundingBox();
  if (!header) throw new Error('Missing navigation');
  for (const title of ['Shapes', 'Format (Ctrl+Shift+P)']) {
    await toolbar.getByTitle(title, { exact: true }).click();
    const panel = editor.locator('div.mxWindow:visible').last();
    await expect(panel).toBeVisible();
    expect((await panel.boundingBox())?.y).toBeGreaterThan(header.y + header.height);
    await toolbar.getByTitle(title, { exact: true }).click();
  }
  await toolbar.getByTitle('Insert', { exact: true }).click();
  await editor.getByText('Table', { exact: true }).hover();
  const grid = editor.locator('.geInsertTablePicker:visible');
  const cell = grid.locator('tr').nth(2).locator('td').nth(3);
  await cell.hover();
  await expect(editor.getByText('4x3', { exact: true })).toBeVisible();
  await cell.click();
  await expect(grid).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.__nivik?.diagram()?.renderer.state.drawio?.xml))
    .toContain('shape=table');
});

test('draw.io keeps a dropped shape in scale during a swipe and its selection tools reachable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/canvas/new?renderer=drawio');
  const editor = page.frameLocator('iframe[title="draw.io"]');
  const drawing = editor.locator('.geDiagramContainer');
  await editor.getByTitle('Shapes', { exact: true }).click();
  const rectangle = editor
    .locator('div.mxWindow')
    .getByRole('button', { name: 'Rectangle', exact: true })
    .first();
  await rectangle.dragTo(drawing, { targetPosition: { x: 1280, y: 55 } });
  const shape = drawing.locator('svg rect[pointer-events="all"][stroke]').first();
  await shape.click();
  const tools = drawing.locator('.geSmInlineToolbar');
  await expect(tools).toBeVisible();
  const header = await page.locator('header').boundingBox();
  const toolbar = await tools.boundingBox();
  const before = await shape.boundingBox();
  if (!header || !toolbar || !before) throw new Error('Missing editor bounds');
  expect(toolbar.y).toBeGreaterThanOrEqual(header.y + header.height);
  await tools.locator('[title]').first().click({ trial: true });

  await page.mouse.move(1200, 220);
  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 4);
  await expect.poll(() => shape.boundingBox().then((b) => b?.y)).toBeCloseTo(before.y - 40, 0);
  expect((await shape.boundingBox())?.width).toBeCloseTo(before.width, 0);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(() => shape.boundingBox().then((b) => b?.width)).toBeGreaterThan(before.width);
});

for (const theme of ['light', 'dark'] as const) {
  test(`draw.io native menus and dialogs follow the ${theme} canvas theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme === 'dark' ? 'light' : 'dark' });
    await page.addInitScript((theme) => {
      localStorage.setItem(
        'nivik.settings.v2',
        JSON.stringify({ version: 0, state: { saved: { theme } } }),
      );
    }, theme);
    await page.goto('/canvas/new?renderer=drawio');
    const editor = page.frameLocator('iframe[title="draw.io"]');
    await editor.getByTitle('Diagram', { exact: true }).click();
    const menu = editor.locator('div.mxPopupMenu:visible').first();
    const dialog = editor.locator('.geDialog:visible').last();
    const colors = await page.evaluate(() => {
      const sample = document.createElement('span');
      document.body.append(sample);
      const resolve = (token: string) => {
        sample.style.backgroundColor = `var(--nv-${token})`;
        return getComputedStyle(sample).backgroundColor;
      };
      const colors = { menu: resolve('glass-liquid'), dialog: resolve('glass') };
      sample.remove();
      return colors;
    });
    await expect(menu).toHaveCSS('background-color', colors.menu);
    await menu.getByText('Page Setup...', { exact: true }).click();
    await expect(dialog).toHaveCSS('background-color', colors.dialog);
    await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  });
}

test('draw.io renders a generated diagram, saves a native edit and reopens it from the library', async ({
  page,
}) => {
  await useTestRuntime(page);
  await page.route('**/v1/runs', async (route) => {
    expect(route.request().postDataJSON().hints.renderer).toBe('drawio');
    await finishTestRun(route);
  });
  await page.goto('/canvas/new?renderer=drawio&prompt=Intake%20-%3E%20Dispatch');
  const editor = page.frameLocator('iframe[title="draw.io"]');
  const drawing = editor.locator('.geDiagramContainer');
  await expect(drawing).toBeVisible();
  await page.getByRole('button', { name: 'Create diagram' }).click();
  const label = drawing.getByText('Intake', { exact: true });
  await expect(label).toBeVisible();
  await expect(drawing.getByText('Dispatch', { exact: true })).toBeVisible();
  await expect.poll(() => edgeCount(page)).toBe(1);
  await label.dblclick();
  const edit = editor.locator('[contenteditable="true"]').filter({ visible: true }).first();
  await expect(edit).toBeFocused();
  await edit.fill('Review request');
  await edit.press('F2');
  await expect
    .poll(() => nodes(page).then((ns) => ns.map((n) => n.label)))
    .toContain('Review request');
  const url = new URL(page.url());
  await page.goto('/library');
  await page.locator('button.nv-folder__open').first().click();
  await expect(page).toHaveURL(new URL(url.pathname, url.origin).href);
  await expect(drawing.getByText('Review request', { exact: true })).toBeVisible();
  await expect(drawing.getByText('Dispatch', { exact: true })).toBeVisible();
  await expect(page.locator('.excalidraw')).toHaveCount(0);
});

async function finishTestRun(route: Route, summary?: string) {
  const request = RunRequestSchema.parse(route.request().postDataJSON());
  const events: string[] = [];
  for await (const event of createMockAgent(createDefaultDeps()).run(request)) {
    if (summary && event.type === 'changeSet') event.changeSet.summary = summary;
    events.push(JSON.stringify(event));
  }
  await route.fulfill({ contentType: 'application/x-ndjson', body: `${events.join('\n')}\n` });
}

test('generate → drag a node → AI edit keeps it pinned → undo the run', async ({ page }) => {
  await useTestRuntime(page);
  await page.route('**/v1/runs', (route) => finishTestRun(route));
  await page.goto('/canvas/new?prompt=Login%20-%3E%20Verify%20-%3E%20Done');
  await expect(page.getByTestId('renderer-host')).toBeVisible();
  await expect(page.locator('.excalidraw canvas').first()).toBeVisible();

  await page.getByRole('button', { name: 'Create diagram' }).click();
  await expect
    .poll(() => nodes(page).then((n) => n.map((node) => node.label)))
    .toEqual(['Login', 'Verify', 'Done']);
  await expect.poll(() => nodes(page).then((n) => n.every((node) => node.position))).toBe(true);
  await expect(page.getByRole('button', { name: 'Undo run' })).toBeVisible();
  // Let the fit-to-content animation settle before converting scene to screen coordinates.
  await page.waitForTimeout(600);

  const start = await centerOf(page, 0);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 40, start.y + 30, { steps: 4 });
  await page.mouse.move(start.x + 220, start.y + 140, { steps: 12 });
  await page.mouse.up();

  await expect.poll(() => nodes(page).then((n) => n[0]?.pinned)).toBe(true);
  const pinned = (await nodes(page))[0]?.position;
  expect(pinned).toBeDefined();
  // The run bar no longer offers to undo a run that is not the latest change.
  await expect(page.getByRole('button', { name: 'Undo run' })).toBeDisabled();

  await page.getByLabel('Describe your diagram').fill('Ship');
  await page.getByRole('button', { name: 'Create diagram' }).click();
  await expect.poll(() => nodes(page).then((n) => n.length)).toBe(4);
  await expect.poll(() => edgeCount(page)).toBe(3);
  expect((await nodes(page))[3]?.label).toBe('Ship');
  expect((await nodes(page))[0]?.position).toEqual(pinned);

  const undo = page.getByRole('button', { name: 'Undo run' });
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect
    .poll(() => nodes(page).then((n) => n.map((node) => node.label)))
    .toEqual(['Login', 'Verify', 'Done']);
  await expect.poll(() => edgeCount(page)).toBe(2);
  expect((await nodes(page))[0]?.position).toEqual(pinned);

  // The diagram survives a reload: it lives in IndexedDB, not in component state.
  await page.reload();
  await expect.poll(() => nodes(page).then((n) => n.length)).toBe(3);
  expect((await nodes(page))[0]?.position).toEqual(pinned);
});

test('composer stops an active run and keeps its review clear of the renderer label', async ({
  page,
}) => {
  await useTestRuntime(page);
  let requests = 0;
  const summary = '保留输入层、隐藏层和输出层的顺序，并显示每个神经元之间的连接。'.repeat(6);
  await page.route('**/v1/runs', async (route) => {
    requests++;
    // Leave the first fetch pending so that only the user's Stop action can finish the run.
    if (requests === 1) return;
    if (requests === 2) return route.fulfill({ status: 503 });
    await finishTestRun(route, summary);
  });

  await page.goto('/canvas/new?prompt=Input%20-%3E%20Output');
  const input = page.getByLabel('Describe your diagram');
  const send = page.getByRole('button', { name: 'Create diagram' });
  const stop = page.getByRole('button', { name: 'Stop generating' });
  const composer = page.locator('form').filter({ has: input });
  await send.click();
  await expect.poll(() => requests).toBe(1);
  await expect(stop).toBeEnabled();
  await expect(send).toHaveCount(0);
  await input.press('Enter');
  await expect(composer).toHaveAttribute('aria-busy', 'true');
  await stop.click();
  await expect(send).toBeEnabled();
  await expect(input).toHaveValue('Input -> Output');
  expect(requests).toBe(1);

  await send.click();
  await expect.poll(() => requests).toBe(2);
  await expect(send).toBeEnabled();
  await expect(input).toHaveValue('Input -> Output');
  await send.click();
  const review = page
    .getByRole('region')
    .filter({ has: page.getByRole('button', { name: 'Accept' }) });
  await expect(review.getByText(summary)).toBeVisible();
  await expect(send).toBeEnabled();
  const tag = page.getByText('Excalidraw', { exact: true }).filter({ visible: true });
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 860 });
    const [bar, label, form] = await Promise.all(
      [review, tag, composer].map((element) => element.boundingBox()),
    );
    if (!bar || !label || !form) throw new Error('Missing canvas controls');
    expect(bar.y + bar.height).toBeLessThan(label.y);
    expect(label.y + label.height).toBeLessThan(form.y);
    expect(bar.x).toBeGreaterThanOrEqual(0);
    expect(bar.x + bar.width).toBeLessThanOrEqual(width);
    await expect(review.getByRole('button', { name: 'Accept' })).toBeInViewport();
  }
  await review.getByRole('button', { name: 'Accept' }).click();
  await expect(review).toHaveCount(0);
  await expect(tag).toBeVisible();
});
