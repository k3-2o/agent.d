import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { initTheme } from '@earendil-works/pi-coding-agent';
import { createEditRenderers } from '../src/pi/render';

let dir: string;

beforeAll(async () => {
  initTheme('dark', false);
  dir = await mkdtemp(join(tmpdir(), 'pi-semantic-edit-render-'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function previewText(args: Record<string, unknown>): Promise<string> {
  const renderers = createEditRenderers();
  const state: Record<string, unknown> = {};
  let resolveInvalidated!: () => void;
  const invalidated = new Promise<void>((resolve) => {
    resolveInvalidated = resolve;
  });
  const context = {
    argsComplete: true,
    cwd: dir,
    state,
    lastComponent: undefined,
    invalidate: resolveInvalidated,
    args,
    isError: false,
  };
  const theme = {
    fg: (_color: string, text: string) => text,
    bg: (_color: string, text: string) => text,
    bold: (text: string) => text,
  };

  const component = renderers.renderCall(args, theme, context);
  await invalidated;
  renderers.renderCall(args, theme, { ...context, lastComponent: component });
  return component.render(120).join('\n');
}

describe('edit preview renderer', () => {
  it('previews only the first file in a multi-file legacy patch', async () => {
    await writeFile(join(dir, 'first.ts'), 'const value = 1;\n', 'utf-8');
    await writeFile(join(dir, 'second.ts'), 'const value = 2;\n', 'utf-8');

    const rendered = await previewText({
      patch:
        'first.ts\n<<<<<<< SEARCH\nconst value = 1;\n=======\nconst value = 10;\n>>>>>>> REPLACE\n' +
        'second.ts\n<<<<<<< SEARCH\nconst value = 2;\n=======\nconst value = 20;\n>>>>>>> REPLACE',
    });

    expect(rendered).toContain('const value = 1;');
    expect(rendered).toContain('const value = 10;');
    expect(rendered).not.toContain('const value = 20;');
  });

  it('previews multiline edits in BOM-prefixed CRLF files', async () => {
    await writeFile(
      join(dir, 'normalized.ts'),
      '\uFEFFbefore\r\nlet a = 1;\r\nlet b = 2;\r\nafter\r\n',
      'utf-8',
    );

    const rendered = await previewText({
      path: 'normalized.ts',
      edits: [
        {
          oldText: 'let a = 1;\nlet b = 2;',
          newText: 'let a = 9;\nlet b = 8;',
        },
      ],
    });

    expect(rendered).toContain('let a = 1;');
    expect(rendered).toContain('let a = 9;');
    expect(rendered).toContain('let b = 8;');
  });
});
