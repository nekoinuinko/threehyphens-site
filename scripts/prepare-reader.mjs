// Run after generating/importing novel or gallery pages: node scripts/prepare-reader.mjs
// Read each work's TOC order and enhance its novel episodes and image pages.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = {};
const galleryCatalog = {};
const version = '20261211-rsvp-next-1';
for (const dir of await fs.readdir(path.join(root, 'works'), { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  const workPath = path.join(root, 'works', dir.name);
  let toc;
  try { toc = await fs.readFile(path.join(workPath, 'index.html'), 'utf8'); } catch { continue; }
  for (const kind of ['illustrations', 'comics']) {
    const expression = new RegExp(`<a class="gallery-page-link" href="\\./${kind}/([^"/]+\\.html)">`, 'g');
    const pages = [...toc.matchAll(expression)].map(match => ({ id: match[1] }));
    if (!pages.length) continue;
    if (new Set(pages.map(p => p.id)).size !== pages.length) throw new Error(`Duplicate gallery page: ${dir.name}/${kind}`);
    galleryCatalog[`${dir.name}/${kind}`] = pages;
    for (let i = 0; i < pages.length; i++) {
      const filename = path.join(workPath, kind, pages[i].id);
      let html = await fs.readFile(filename, 'utf8');
      if (!html.includes('class="gallery-collection"')) throw new Error(`Missing gallery: ${filename}`);
      const bottom = html.match(/<nav class="gallery-pagination gallery-pagination--bottom"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
      const next = bottom?.match(/<a class="next" rel="next" href="\.\/([^"/]+)"/)?.[1];
      if (!bottom || next !== pages[i + 1]?.id) throw new Error(`Gallery navigation does not match TOC: ${filename}`);
      if (!html.includes('assets/reader/gallery-reader.js')) {
        html = html.replace('  </head>',
          `    <link rel="stylesheet" href="../../../assets/reader/reader.css?v=${version}">\n` +
          `    <script defer src="../../../assets/reader/gallery-catalog.js?v=${version}"></script>\n` +
          `    <script defer src="../../../assets/reader/handsfree.js?v=${version}"></script>\n` +
          `    <script defer src="../../../assets/reader/gallery-reader.js?v=${version}"></script>\n  </head>`);
      }
      html = html.replace(/(assets\/reader\/(?:reader\.css|[\w-]+\.js)\?v=)[^"\s]+/g, `$1${version}`);
      await fs.writeFile(filename, html);
    }
  }
  if (!toc.includes('novel-page series-page')) continue;
  const episodes = [...toc.matchAll(/<a class="episode-link" href="\.\/episodes\/([^"/]+\.html)">([\s\S]*?)<\/a>/g)].map(m => ({ id: m[1] }));
  if (!episodes.length) continue;
  if (new Set(episodes.map(e => e.id)).size !== episodes.length) throw new Error(`Duplicate episode: ${dir.name}`);
  // The index displays the episode number separately. Keep the full original
  // heading in the reader catalog for history, notices and reading tools.
  for (const episode of episodes) {
    const filename = path.join(workPath, 'episodes', episode.id);
    const episodeHtml = await fs.readFile(filename, 'utf8');
    const heading = episodeHtml.match(/<h1(?:\s[^>]*)?>([\s\S]*?)<\/h1>/)?.[1];
    if (heading == null) throw new Error(`Missing episode heading: ${filename}`);
    episode.title = heading.replace(/<[^>]*>/g, '');
  }
  catalog[dir.name] = episodes;
  for (const filename of ['index.html', ...episodes.map(e => `episodes/${e.id}`)]) {
    const fullPath = path.join(workPath, filename);
    let html = await fs.readFile(fullPath, 'utf8');
    if (filename !== 'index.html' && !html.includes('id="story-body"')) throw new Error(`Missing story: ${fullPath}`);
    const prefix = filename === 'index.html' ? '../../' : '../../../';
    if (!html.includes('data-reader-work=')) html = html.replace(/<body class="([^"]+)"/, `<body class="$1" data-reader-work="${dir.name}"`);
    if (!html.includes('assets/reader/reader.css')) html = html.replace('  </head>', `    <link rel="stylesheet" href="${prefix}assets/reader/reader.css?v=20261210-1">\n    <script defer src="${prefix}assets/reader/catalog.js?v=20261210-1"></script>\n    <script defer src="${prefix}assets/reader/reader.js?v=20261210-1"></script>\n  </head>`);
    if (filename !== 'index.html' && !html.includes('assets/reader/handsfree.js')) {
      html = html.replace(/(    <script defer src="[^"]*assets\/reader\/reader\.js[^"\s]*"><\/script>)/,
        `    <script defer src="${prefix}assets/reader/handsfree.js?v=${version}"></script>\n$1`);
    }
    if (filename !== 'index.html' && !html.includes('assets/reader/rsvp.js')) {
      html = html.replace(/(    <script defer src="[^"]*assets\/reader\/reader\.js[^"\s]*"><\/script>)/,
        `    <script defer src="${prefix}assets/reader/rsvp.js?v=${version}"></script>\n$1`);
    }
    html = html.replace(/(assets\/reader\/(?:reader\.(?:css|js)|handsfree\.js|rsvp\.js)\?v=)[^"\s]+/g, `$1${version}`);
    if (filename !== 'index.html') {
      const index = episodes.findIndex(e => `episodes/${e.id}` === filename);
      const bottomNav = html.match(/<nav class="episode-nav"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
      const tocHref = bottomNav?.match(/class="toc-link" href="([^"]+)"/)?.[1];
      if (!tocHref) throw new Error(`Missing episode TOC link: ${fullPath}`);
      const previous = episodes[index - 1];
      const next = episodes[index + 1];
      const titleNav = `<nav class="reader-title-nav" aria-label="タイトル下の各話ナビゲーション">\n` +
        `              ${previous ? `<a class="prev" rel="prev" href="./${previous.id}">← EP. ${previous.id.replace(/\.html$/, '')}</a>` : '<span class="reader-title-nav-disabled prev" aria-disabled="true">← 前の話</span>'}\n` +
        `              <a class="toc-link" href="${tocHref}">目次</a>\n` +
        `              ${next ? `<a class="next" rel="next" href="./${next.id}">EP. ${next.id.replace(/\.html$/, '')} →</a>` : '<span class="reader-title-nav-disabled next" aria-disabled="true">次の話 →</span>'}\n` +
        '            </nav>';
      const oldNav = /<a class="toc-shortcut"[^>]*>[\s\S]*?<\/a>|<nav class="reader-title-nav"[^>]*>[\s\S]*?<\/nav>/;
      if (!oldNav.test(html)) throw new Error(`Missing title navigation position: ${fullPath}`);
      html = html.replace(oldNav, () => titleNav);
    }
    await fs.writeFile(fullPath, html);
  }
}
await fs.writeFile(path.join(root, 'assets/reader/catalog.js'), `/* Generated by scripts/prepare-reader.mjs; keep TOC order. */\nwindow.NovelReaderCatalog = ${JSON.stringify(catalog, null, 2)};\n`);
await fs.writeFile(path.join(root, 'assets/reader/gallery-catalog.js'), `/* Generated by scripts/prepare-reader.mjs; keep gallery TOC order. */\nwindow.NovelReaderGalleryCatalog = ${JSON.stringify(galleryCatalog, null, 2)};\n`);
console.log(Object.entries(catalog).map(([work, episodes]) => `${work}: ${episodes.length} episodes`).join('\n'));
console.log(Object.entries(galleryCatalog).map(([work, pages]) => `${work}: ${pages.length} gallery pages`).join('\n'));
await import('./prepare-rsvp.mjs');
