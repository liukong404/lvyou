// Generates apps/mobile/src/components/icon-paths.ts from the Lucide Vue components.
// App-side uni-app pages cannot render raw <svg> tags, so AppIcon paints Lucide
// shapes through CSS masks. Run: node apps/mobile/scripts/gen-icon-paths.mjs
import { createSSRApp, h } from 'vue';
import { renderToString } from '@vue/server-renderer';
import * as Lucide from 'lucide-vue-next';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const iconSource = readFileSync(resolve(root, 'src/components/AppIcon.vue'), 'utf8');
const mapBlock = iconSource.match(/const iconMap = \{([\s\S]*?)\} as const;/);
if (!mapBlock) {
  throw new Error('iconMap block not found in AppIcon.vue');
}
const pairs = [...mapBlock[1].matchAll(/'?([a-z0-9-]+)'?:\s*([A-Za-z0-9]+),/g)].map((match) => [match[1], match[2]]);
const paths = {};
for (const [kebab, local] of pairs) {
  const Icon = Lucide[local];
  if (!Icon) {
    throw new Error(`Lucide icon not found: ${local}`);
  }
  const app = createSSRApp({ render: () => h(Icon, { size: 24, 'stroke-width': 1.75 }) });
  const html = await renderToString(app);
  const inner = html.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  if (!inner || inner === html) {
    throw new Error(`Could not extract SVG body for ${local}`);
  }
  paths[kebab] = inner;
}

const lines = [
  '// Generated from lucide-vue-next v0.468.0 (ISC) by scripts/gen-icon-paths.mjs.',
  '// Do not edit by hand.',
  'export const ICON_PATHS = {',
  ...Object.entries(paths).map(([name, body]) => `  ${JSON.stringify(name)}: ${JSON.stringify(body)},`),
  '} as const;',
  '',
];
writeFileSync(resolve(root, 'src/components/icon-paths.ts'), lines.join('\n'), 'utf8');
console.log(`Generated ${Object.keys(paths).length} icon paths.`);
