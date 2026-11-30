import { expect, test } from '@playwright/test';
import { type Diagram, rectOf, rectsIntersect } from '../packages/ir/src';

// Unstyled model output exercises semantic defaults, nested groups, branches, and a feedback path.
const reviewNodes = [
  ['author', '作者提交修订稿', 'authoring'],
  ['editor', '编辑核对原文与引用', 'review'],
  ['facts', '核实数据来源', 'review'],
  ['rights', '检查图片授权', 'review'],
  ['decision', '可以刊发？', 'publication'],
  ['revise', '修改并说明理由', 'authoring'],
  ['publish', '排版并刊发', 'publication'],
] as const;
const reviewLinks = [
  ['author', 'editor', '稿件'],
  ['editor', 'facts', '数据与引文'],
  ['editor', 'rights', '配图'],
  ['facts', 'decision', '核查记录'],
  ['rights', 'decision', '授权结果'],
  ['decision', 'revise', '退修'],
  ['revise', 'editor', '提交修订'],
  ['decision', 'publish', '通过'],
] as const;
const reviewActions = [
  { op: 'setDiagram', patch: { layout: { direction: 'RIGHT' } } },
  ...[
    ['newsroom', '编辑部', null],
    ['authoring', '作者', null],
    ['review', '事实与版权核查', 'newsroom'],
    ['publication', '终审', 'newsroom'],
  ].map(([id, label, parent]) => ({
    op: 'addGroup',
    group: { id, label, role: 'boundary', parent },
    members: [],
  })),
  ...reviewNodes.map(([id, label, parent]) => ({
    op: 'addNode',
    node: { id, type: id === 'decision' ? 'diamond' : 'rounded', label, parent },
  })),
  ...reviewLinks.map(([source, target, label]) => ({
    op: 'addEdge',
    edge: { id: `${source}-${target}`, type: 'flow', source, target, label },
  })),
];

for (const scenario of [
  'same tab',
  'other tab with a device key',
  'other tab after upgrading session storage in settings',
  'other tab with a session key',
  'other tab with a session key then remembered on the canvas',
] as const) {
  test(`generate from settings saved in ${scenario}`, async ({ page, context }) => {
    const sameTab = scenario === 'same tab';
    const fresh = scenario === 'other tab with a device key';
    const deviceKey = fresh || scenario === 'other tab after upgrading session storage in settings';
    if (!fresh) {
      await context.addInitScript(() => {
        if (!localStorage.getItem('nivik.settings.v2'))
          localStorage.setItem(
            'nivik.settings.v2',
            JSON.stringify({ version: 7, state: { saved: { keyStorage: 'session' } } }),
          );
      });
    }
    const rememberOnCanvas =
      scenario === 'other tab with a session key then remembered on the canvas';
    if (fresh) await page.setViewportSize({ width: 1600, height: 1000 });
    if (!sameTab) {
      await page.goto('/canvas/new');
      await expect(page.locator('.excalidraw canvas').first()).toBeVisible();
    }
    const settings = sameTab ? page : await context.newPage();
    await settings.goto('/settings/ai');
    await settings.getByRole('button', { name: 'Add model' }).first().click();
    await settings.locator('#provider-url').fill('http://localhost:3000/test-model/v1');
    await settings.locator('#provider-model').fill('test-model');
    await settings.locator('#provider-name').fill('DeepSeek');
    const save = settings.getByRole('button', {
      name: fresh ? 'Save model' : deviceKey ? 'Save on this device' : 'Use only in this tab',
      exact: true,
    });
    await save.click();
    await expect(settings.locator('#provider-key')).toBeFocused();
    await expect(settings.locator('#provider-key-error')).toBeVisible();
    const testKey = 'integration-test-credential';
    await settings.locator('#provider-key').fill(testKey);
    await save.click();
    await expect(
      settings.getByText(deviceKey ? 'Key on this device' : 'Key in session', { exact: true }),
    ).toBeVisible();
    if (sameTab) {
      const documentStart = await page.evaluate(() => performance.timeOrigin);
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('link', { name: 'Canvas', exact: true }).click();
      await expect(page.locator('.excalidraw canvas').first()).toBeVisible();
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
    } else {
      await settings.close();
    }

    // Exercise the real Worker and SDK. Only the provider's SSE responses are fixtures.
    const turns: { name: string; input: Record<string, unknown> }[] = [
      {
        name: 'applyActions',
        input: {
          actions: fresh
            ? reviewActions
            : [
                { op: 'addNode', node: { id: 'planner', type: 'box', label: 'Planner' } },
                { op: 'addNode', node: { id: 'executor', type: 'box', label: 'Executor' } },
                {
                  op: 'addEdge',
                  edge: { id: 'plan-exec', type: 'flow', source: 'planner', target: 'executor' },
                },
              ],
        },
      },
      { name: 'finish', input: { summary: 'Added the planner and executor.' } },
    ];
    const answer = 'Focus on scheduling and running tools.';
    if (sameTab) {
      turns.unshift({
        name: 'ask',
        input: {
          text: 'Which system do you mean?',
          choices: ['The hosted service'],
          allowFreeText: true,
        },
      });
    }
    let calls = 0;
    await context.route('**/test-model/v1/chat/completions', async (route) => {
      expect(await route.request().headerValue('authorization')).toBe(`Bearer ${testKey}`);
      const turn = turns[calls++];
      if (sameTab && calls === 2) {
        const messages = route.request().postDataJSON().messages as {
          role: string;
          content: unknown;
        }[];
        expect(
          messages.some((m) => m.role === 'tool' && JSON.stringify(m.content).includes(answer)),
        ).toBe(true);
      }
      if (!turn) return route.abort();
      const tool = {
        index: 0,
        id: `call-${calls}`,
        type: 'function',
        function: { name: turn.name, arguments: JSON.stringify(turn.input) },
      };
      const packet = (delta: object, reason: string | null) =>
        JSON.stringify({
          id: `chat-${calls}`,
          object: 'chat.completion.chunk',
          created: 1,
          model: 'test-model',
          choices: [{ index: 0, delta, finish_reason: reason }],
        });
      await route.fulfill({
        contentType: 'text/event-stream',
        body: [
          `data: ${packet({ role: 'assistant', tool_calls: [tool] }, null)}`,
          `data: ${packet({}, 'tool_calls')}`,
          'data: [DONE]',
          '',
        ].join('\n\n'),
      });
    });
    await page
      .getByLabel('Describe your diagram')
      .fill(fresh ? '画出稿件分头核查、退修和刊发的过程' : 'harness架构图');
    await page.getByRole('button', { name: 'Create diagram' }).click();
    if (sameTab) {
      await expect(page.getByText('Which system do you mean?')).toBeVisible();
      expect(await page.evaluate(() => window.__nivik?.diagram()?.nodes.length)).toBe(0);
      await page.getByLabel('Enter your answer').fill(answer);
      await page.getByRole('button', { name: 'Send answer' }).click();
    }
    if (!sameTab && !deviceKey) {
      const password = page.getByLabel('API key for DeepSeek', { exact: true });
      await expect(password).toBeFocused();
      await expect(page.getByText('test-model · localhost:3000')).toBeVisible();
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(page.getByLabel('Describe your diagram')).toHaveValue('harness架构图');
      expect(calls).toBe(0);
      await page.getByRole('button', { name: 'Create diagram' }).click();
      await password.fill(testKey);
      if (rememberOnCanvas)
        await page.getByRole('checkbox', { name: /Remember model keys/ }).check();
      await page.getByRole('button', { name: 'Save and generate' }).click();
      await expect(password).toHaveCount(0);
    }
    await expect
      .poll(() => page.evaluate(() => window.__nivik?.diagram()?.nodes.map((n) => n.label)))
      .toEqual(fresh ? reviewNodes.map((n) => n[1]) : ['Planner', 'Executor']);
    expect(calls).toBe(sameTab ? 3 : 2);
    await expect
      .poll(() => page.evaluate(() => window.__nivik?.diagram()?.edges.length))
      .toBe(fresh ? reviewLinks.length : 1);
    await expect(page.getByLabel('Describe your diagram')).toHaveValue('');
    if (fresh) {
      const diagram = (await page.evaluate(() => window.__nivik?.diagram())) as unknown as Diagram;
      expect(diagram.theme.strokeStyle).toBe('sketch');
      expect(new Set(diagram.nodes.map((n) => n.style?.palette)).size).toBe(3);
      for (const [i, a] of diagram.nodes.entries()) {
        expect(a.position).toBeDefined();
        for (const b of diagram.nodes.slice(i + 1)) {
          const first = rectOf(a);
          const second = rectOf(b);
          if (!first || !second) throw new Error('Generated node has no layout bounds');
          expect(rectsIntersect(first, second), `${a.label} / ${b.label}`).toBe(false);
        }
      }
      await page.getByRole('button', { name: 'Accept', exact: true }).click();
      await page.screenshot({ path: test.info().outputPath('editorial-review.png') });
    }
    if (!sameTab && !deviceKey) {
      if (rememberOnCanvas) {
        await page.reload();
        await expect(page.locator('.excalidraw canvas').first()).toBeVisible();
      }
      turns.push({ name: 'finish', input: { summary: 'Kept the diagram.' } });
      await page.getByLabel('Describe your diagram').fill('Keep this layout');
      await page.getByRole('button', { name: 'Create diagram' }).click();
      await expect.poll(() => calls).toBe(3);
      await expect(page.getByLabel('Describe your diagram')).toHaveValue('');
    }
  });
}
