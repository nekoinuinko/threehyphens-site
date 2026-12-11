import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createTokenizer, storyParagraphs, analyzeParagraphs } from './rsvp-language.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const context = { window: {} };
vm.runInNewContext(await fs.readFile(path.join(root, 'assets/reader/catalog.js'), 'utf8'), context);
const tokenizer = await createTokenizer();
let count = 0, phrases = 0;
for (const [work, episodes] of Object.entries(context.window.NovelReaderCatalog)) {
  for (const episode of episodes) {
    const filename = path.join(root, 'works', work, 'episodes', episode.id);
    let html = await fs.readFile(filename, 'utf8');
    const data = analyzeParagraphs(storyParagraphs(html), tokenizer);
    html = html.replace(/    <script type="application\/json" id="rsvp-analysis">[^<]*<\/script>\r?\n/g, '');
    const marker = /    <script defer src="[^"]*assets\/reader\/rsvp\.js[^"\s]*"><\/script>/;
    if (!marker.test(html)) throw new Error(`Missing RSVP script: ${filename}`);
    html = html.replace(marker, script => `    <script type="application/json" id="rsvp-analysis">${JSON.stringify(data)}</script>\n${script}`);
    await fs.writeFile(filename, html); count++; phrases += data.ends.length;
  }
}
console.log(`RSVP morphological analysis: ${count} episodes, ${phrases} phrase boundaries`);
