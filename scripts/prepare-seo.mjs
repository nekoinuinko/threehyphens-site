// Maintain search metadata and a sitemap for the published GitHub Pages site.
// Run whenever a public HTML page is added: npm run prepare-seo
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = 'https://nekoinuinko.github.io/threehyphens-site/';
const home = 'index.html';
const profile = 'activity/index.html';
const siteId = `${base}${home}#website`;
const personId = `${base}${profile}#author`;
const author = 'threehyphens';
const analyticsTag = '    <script defer src="https://cloud.umami.is/script.js" data-website-id="94a1def1-9e7d-4c23-b946-ad3951346d08" data-domains="nekoinuinko.github.io" data-exclude-search="true" data-exclude-hash="true" data-do-not-track="true"></script>';
const homeTitle = 'threehyphens公式サイト｜バールナース・その他小説・漫画・イラスト';
const homeDescription = 'threehyphensの公式個人創作サイト。完結済み長編小説『バールナース（Crowbar Nurse）』をはじめとする小説、漫画、イラスト、番外短編を無料公開。文字サイズや行間の調整、自動スクロールなどの読書機能も利用できます。';
const crowbarPath = 'works/crowbar-nurse/index.html';
const crowbarSynopsis = 'ゾンビゲームに似た異世界に迷い込んだ新人看護師とゲーム開発者が、生き残りと元の世界への帰還を目指す現代ファンタジー恋愛小説。';
const crowbarDescription = `threehyphensによる完結済み小説『バールナース（Crowbar Nurse）』の公式掲載ページ。${crowbarSynopsis}本編、イラスト、番外短編集を公式サイトで無料公開しています。`;
const workInfo = {
  'crowbar-nurse': {
    name: 'バールナース',
    alternateName: ['Crowbar Nurse', 'バールナース～新人ナースとこじらせ開発者の異世界チートはゾンビゲーのち身バレ。ところにより恋になるでしょう。～', 'バールナース～ゾンビゲームの異世界に迷い込んだ新人看護師、攻略知識を武器にゲーム開発者と生き残る～'],
    type: 'Book',
    description: crowbarDescription,
    title: 'バールナース（Crowbar Nurse）｜公式サイト・本編全話・イラスト | threehyphens',
    genre: ['現代ファンタジー', '恋愛', '異世界', 'お仕事'],
    image: 'assets/images/work-cards/crowbar-nurse.png',
    sameAs: ['https://kakuyomu.jp/works/1177354054888779415', 'https://ncode.syosetu.com/n0160fy/'],
  },
  'crowbar-nurse-short-stories': { name: 'バールナース番外短編集', title: 'バールナース番外短編集｜公式サイト | threehyphens', description: 'threehyphensによる『バールナース』本編完結後の社会人恋愛短編集。作者の公式サイトで無料公開しています。', type: 'CreativeWorkSeries', sameAs: ['https://kakuyomu.jp/works/1177354054890815628'] },
  'father-essay': { name: '父上エッセイ', title: '父上エッセイ｜公式サイト | threehyphens', description: 'threehyphensによる、父上の思い出と個人的なエッセイを集めた作品。作者公式サイトで無料公開しています。', type: 'CreativeWorkSeries' },
  'moto-yusha': { name: '元勇者、わが子と国道沿いを楽しむ', title: '元勇者、わが子と国道沿いを楽しむ｜公式サイト | threehyphens', description: 'threehyphensによる、勇者とラスボス令嬢のロードサイドを舞台にした小説。作者公式サイトで無料公開しています。', type: 'Book', sameAs: ['https://kakuyomu.jp/works/822139838553886186'] },
  'okan-comic': { name: 'オカン漫画', title: 'オカン漫画｜公式サイト | threehyphens', description: 'threehyphensによるオリジナル漫画「オカン漫画」。父上エッセイにつながる漫画を作者公式サイトで無料公開しています。', type: 'CreativeWorkSeries' },
  'oshimai-nekochan': { name: 'オシマイのネコチャン', title: 'オシマイのネコチャン｜公式サイト | threehyphens', description: 'threehyphensの小説マスコット「オシマイのネコチャン」の漫画まとめ。作者公式サイトで無料公開しています。', type: 'CreativeWorkSeries' },
};

const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const unesc = value => value.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>');
const absolute = rel => new URL(rel, base).href;
const jsonScript = graph => JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2).replaceAll('<', '\\u003c');
const person = {
  '@type': 'Person', '@id': personId, name: author, url: absolute(profile),
  image: absolute('activity/assets/profile-avatar.png'),
  sameAs: [
    'https://twitter.com/threehyphens',
    'https://bsky.app/profile/threehyphens.bsky.social',
    'https://www.pinterest.jp/surihaithree/',
    'https://www.pixiv.net/users/5181358',
    'https://kakuyomu.jp/users/barunacyu',
    'https://note.com/threehyphens',
    'https://3hyphens.home.blog/',
    'https://sousakuoishii.hatenablog.com/',
  ],
};
const website = { '@type': 'WebSite', '@id': siteId, name: author, url: absolute(home), inLanguage: 'ja', description: homeDescription, publisher: { '@id': personId } };

async function walk(dir) {
  const entries = await fs.readdir(path.join(root, dir), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(rel));
    else if (entry.isFile() && entry.name.endsWith('.html')) files.push(rel);
  }
  return files;
}

function setMeta(head, name, value, nl) {
  const tag = `<meta name="${name}" content="${esc(value)}">`;
  const pattern = new RegExp(`<meta\\b[^>]*\\bname=["']${name}["'][^>]*>`, 'gi');
  return pattern.test(head) ? head.replace(pattern, tag) : head.replace(/<\/head>/i, `  ${tag}${nl}  </head>`);
}

function prepareHtml(html, rel) {
  const nl = html.includes('\r\n') ? '\r\n' : '\n';
  const originalHead = html.match(/<head\b[^>]*>[\s\S]*?<\/head>/i)?.[0];
  if (!originalHead) throw new Error(`Missing head: ${rel}`);
  let head = originalHead;
  const oldTitle = head.match(/<title>([\s\S]*?)<\/title>/i)?.[1];
  if (!oldTitle) throw new Error(`Missing title: ${rel}`);
  const oldDescription = head.match(/<meta\s+name="description"\s+content="([^"]*)"/i)?.[1];
  const workKey = rel.match(/^works\/([^/]+)\//)?.[1];
  const work = workInfo[workKey];
  const isWorkIndex = rel === `works/${workKey}/index.html`;
  let title = unesc(oldTitle);
  let description = oldDescription ? unesc(oldDescription) : `${title}。threehyphensの公式サイト。`;
  let graph = [];

  if (rel === home) {
    title = homeTitle;
    description = homeDescription;
    graph = [website, person];
  } else if (rel === profile) {
    title = 'threehyphens｜作者プロフィール・活動紹介・公式リンク';
    description = '小説・漫画・イラストを制作するthreehyphensの公式プロフィール。作品、SNS、ブログ、ショップ、依頼窓口などをまとめています。';
    graph = [person, { '@type': 'ProfilePage', '@id': `${absolute(rel)}#profile`, url: absolute(rel), name: title, description, inLanguage: 'ja', mainEntity: { '@id': personId }, isPartOf: { '@id': siteId } }];
  } else if (isWorkIndex && work) {
    title = work.title;
    description = work.description;
    const entry = { '@type': work.type, '@id': `${absolute(rel)}#work`, name: work.name, url: absolute(rel), description, inLanguage: 'ja', author: { '@id': personId }, isAccessibleForFree: true, mainEntityOfPage: absolute(rel) };
    if (work.alternateName) entry.alternateName = work.alternateName;
    if (work.genre) entry.genre = work.genre;
    if (work.image) entry.image = absolute(work.image);
    if (work.sameAs) entry.sameAs = work.sameAs;
    if (workKey === 'crowbar-nurse-short-stories') entry.about = { '@id': `${absolute(crowbarPath)}#work` };
    graph = [person, entry];
  }

  // Preserve each episode/gallery's own title and description. Canonical URLs
  // use the existing index.html paths, not a competing duplicate URL.
  if (title !== unesc(oldTitle)) head = head.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`);
  if (!oldDescription || description !== unesc(oldDescription)) head = setMeta(head, 'description', description, nl);
  head = setMeta(head, 'author', author, nl);
  head = head.replace(/^[ \t]*<link\b[^>]*\brel=["']canonical["'][^>]*>\s*\r?\n?/gmi, '');
  head = head.replace(/^[ \t]*<script\b[^>]*\bid="site-seo-data"[^>]*>[\s\S]*?<\/script>\r?\n/gmi, '');
  // Keep exactly one tracker on each public page, including pages added later.
  head = head.replace(/^[ \t]*<script\b[^>]*\bsrc=["']https:\/\/cloud\.umami\.is\/script\.js["'][^>]*>\s*<\/script>\r?\n/gmi, '');
  const lines = [`    <link rel="canonical" href="${esc(absolute(rel))}">`];
  if (graph.length) lines.push(`    <script type="application/ld+json" id="site-seo-data">${nl}${jsonScript(graph).replaceAll('\n', nl)}${nl}    </script>`);
  lines.push(analyticsTag);
  head = head.replace(/<\/head>/i, `${lines.join(nl)}${nl}  </head>`).replace(/(^[ \t]+)(?=    <link rel="canonical")/m, '');
  return html.replace(originalHead, head);
}

const check = process.argv.includes('--check');
const pages = [home, ...await walk('activity'), ...await walk('works')].sort();
if (!pages.includes(crowbarPath) || !pages.includes(profile)) throw new Error('Expected public pages missing');
let changed = 0;
for (const rel of pages) {
  const filename = path.join(root, rel);
  const original = await fs.readFile(filename, 'utf8');
  const next = prepareHtml(original, rel);
  if (original !== next) {
    changed++;
    if (!check) await fs.writeFile(filename, next, 'utf8');
    else console.error(`SEO metadata out of date: ${rel}`);
  }
}

const sitemap = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...pages.map(rel => `  <url><loc>${esc(absolute(rel))}</loc></url>`), '</urlset>', ''].join('\n');
const sitemapPath = path.join(root, 'sitemap.xml');
const oldSitemap = await fs.readFile(sitemapPath, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; return ''; });
if (oldSitemap !== sitemap) {
  if (check) { console.error('sitemap.xml is out of date'); changed++; }
  else await fs.writeFile(sitemapPath, sitemap, 'utf8');
}
if (check && changed) process.exitCode = 1;
console.log(`${check ? 'Checked' : 'Prepared'} ${pages.length} public pages; ${changed} HTML changes${check ? ' required' : ''}. Sitemap: ${pages.length} URLs.`);
