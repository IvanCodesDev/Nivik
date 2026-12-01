import { createHash } from 'node:crypto';
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const release = JSON.parse(await readFile(new URL('./release.json', import.meta.url), 'utf8'));

const base = fileURLToPath(new URL('../../apps/web/public/vendor/drawio/', import.meta.url));
const target = path.join(base, release.version);
const marker = path.join(target, '.ready');
// The editor runs in its own document. Publish the same theme used by the host,
// including when the pinned editor has already been installed.
await mkdir(base, { recursive: true });
await copyFile(new URL('../ui/src/tokens.css', import.meta.url), path.join(base, 'tokens.css'));
async function installed() {
  return access(marker).then(
    () => true,
    () => false,
  );
}
async function download() {
  const urls = [
    `https://api.github.com/repos/jgraph/drawio/releases/assets/${release.asset}`,
    `https://github.com/jgraph/drawio/releases/download/v${release.version}/draw.war`,
  ];
  let failure;
  for (const url of urls) {
    try {
      const response = await fetch(url, {
        headers: { Accept: 'application/octet-stream' },
        signal: AbortSignal.timeout(120000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      failure = error;
    }
  }
  throw new Error(
    'Could not download draw.io. Set NIVIK_DRAWIO_ARCHIVE to the pinned draw.war to install offline.',
    { cause: failure },
  );
}
if (!(await installed())) {
  const archive = process.env.NIVIK_DRAWIO_ARCHIVE
    ? await readFile(process.env.NIVIK_DRAWIO_ARCHIVE)
    : await download();
  if (createHash('sha256').update(archive).digest('hex') !== release.sha256)
    throw new Error('draw.io archive checksum mismatch');
  const staging = await mkdtemp(path.join(base, '.install-'));
  try {
    // Only publish the browser editor and its resources, never the WAR's Java web application.
    const files = unzipSync(archive, {
      filter: ({ name }) =>
        !name.endsWith('/') &&
        (/^(index\.html|favicon\.ico|shortcuts\.svg|export-fonts\.css)$/.test(name) ||
          /^(js|mxgraph|resources|styles|images|img|shapes|stencils|math4)\//.test(name)),
    });
    for (const [name, data] of Object.entries(files)) {
      const dest = path.resolve(staging, name);
      if (!dest.startsWith(staging + path.sep)) throw new Error('Invalid draw.io asset path');
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, data);
    }
    const index = path.join(staging, 'index.html');
    const html = await readFile(index, 'utf8');
    const entry = '<script src="js/main.js"></script>';
    if (!html.includes(entry)) throw new Error('Unexpected draw.io startup script');
    await writeFile(index, html.replace(entry, '<script src="/drawio-entry.js"></script>'));
    await writeFile(
      path.join(staging, 'LICENSE'),
      await readFile(new URL('./UPSTREAM-LICENSE', import.meta.url)),
    );
    await writeFile(path.join(staging, '.ready'), release.sha256);
    try {
      await rename(staging, target);
    } catch (error) {
      if (!(await installed())) throw error;
    }
  } finally {
    await rm(staging, { force: true, recursive: true });
  }
}
