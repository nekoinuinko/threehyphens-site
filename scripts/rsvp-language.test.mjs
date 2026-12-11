import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createTokenizer, phraseAnalysis, analyzeParagraphs, storyParagraphs, characters } from './rsvp-language.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tokenizer = await createTokenizer();
const runtime = { window: {}, Intl };
vm.runInNewContext((await fs.readFile(path.join(root, 'assets/reader/rsvp.js'), 'utf8')).replace('  window.NovelReaderRSVP = function', '  window.testRSVP = {split, applyAnalysis};\n  window.NovelReaderRSVP = function'), runtime);
const { split, applyAnalysis } = runtime.window.testRSVP;
function prepared(texts) {
  let start = 0;
  const paras = texts.map(text => { const chars = characters(text), para = { chars, start }; start += chars.length; return para; });
  assert.ok(applyAnalysis(paras, analyzeParagraphs(texts, tokenizer)));
  return paras;
}
function phrases(text) {
  const chars = characters(text), { ends } = phraseAnalysis(text, tokenizer);
  let previous = 0;
  return ends.map(end => { const result = chars.slice(previous, end).join(''); previous = end; return result; });
}
test('助詞・助動詞・活用語尾・接尾辞・複合語を文節にまとめる', () => {
  assert.deepEqual(phrases('彼女は小説を読み始めました。'), ['彼女は', '小説を', '読み始めました。']);
  assert.deepEqual(phrases('形態素解析を使って自然な文章に調整できます。'), ['形態素解析を', '使って', '自然な', '文章に', '調整できます。']);
  assert.deepEqual(phrases('私は名もなき新人看護師。'), ['私は', '名もなき', '新人看護師。']);
  assert.deepEqual(phrases('東京都立大学の情報処理システムを開発していました。'), ['東京都立大学の', '情報処理システムを', '開発していました。']);
  assert.deepEqual(phrases('表示文字数は目安にして、意味のまとまりを優先してほしいです。'), ['表示文字数は', '目安にして、', '意味の', 'まとまりを', '優先してほしいです。']);
});
test('表示文字数や画面幅を超えても単語・文節を途中で切らない', () => {
  const paras = prepared(['東京都立大学の情報処理システムを開発していました。']);
  const chunks = split(paras, 5, text => characters(text).length <= 6);
  assert.deepEqual(Array.from(chunks, chunk => chunk.text), ['東京都立大学の', '情報処理システムを', '開発していました。']);
  assert.ok(chunks.some(chunk => characters(chunk.text).length > 5));
  const all = chunks.map(chunk => chunk.text).join('');
  assert.equal(all, paras[0].chars.join(''));
});
test('句読点・かぎ括弧・絵文字・結合文字を失わず、古い解析データを拒否する', () => {
  const texts = ['「今日は家族👨‍👩‍👧‍👦で旅行に行きました。」', 'か\u3099んばっている子ども達👦👶の話です。'];
  const paras = prepared(texts), chunks = split(paras, 5);
  assert.equal(chunks.map(chunk => chunk.text).join(''), texts.join(''));
  assert.ok(chunks.some(chunk => chunk.text.includes('👨‍👩‍👧‍👦')));
  const data = analyzeParagraphs(texts, tokenizer);
  assert.equal(applyAnalysis(paras, { ...data, hash: 'outdated' }), false);
  assert.equal(applyAnalysis(paras, { ...data, ends: [2, 1] }), false);
});
test('全文166話の解析データと本文が一致し、すべての分割位置が文節境界', async () => {
  const context = { window: {} };
  vm.runInNewContext(await fs.readFile(path.join(root, 'assets/reader/catalog.js'), 'utf8'), context);
  let episodes = 0, chunksChecked = 0;
  const longest = [];
  for (const [work, items] of Object.entries(context.window.NovelReaderCatalog)) for (const item of items) {
    const html = await fs.readFile(path.join(root, 'works', work, 'episodes', item.id), 'utf8');
    const texts = storyParagraphs(html), paras = prepared(texts);
    const data = JSON.parse(html.match(/id="rsvp-analysis">([^<]*)<\/script>/)[1]);
    assert.equal(JSON.stringify(data), JSON.stringify(analyzeParagraphs(texts, tokenizer)));
    const permitted = new Set([0, ...data.ends]);
    for (const count of [5, 20, 60]) {
      const chunks = split(paras, count, text => characters(text).length <= 15);
      assert.equal(chunks.map(chunk => chunk.text).join(''), texts.join(''));
      for (const chunk of chunks) { assert.ok(permitted.has(chunk.start)); assert.ok(permitted.has(chunk.end)); }
      chunksChecked += chunks.length;
      const middle = chunks[Math.floor(chunks.length / 2)]?.start || 0;
      const tail = split(paras, count, () => true, middle);
      assert.equal(tail.map(chunk => chunk.text).join(''), characters(texts.join('')).slice(middle).join(''));
    }
    for (const text of texts) for (const phrase of phrases(text)) if (characters(phrase).length > 24) longest.push({work,id:item.id,length:characters(phrase).length,phrase});
    episodes++;
  }
  assert.equal(episodes, 166);
  console.log(`Checked ${episodes} episodes, ${chunksChecked} chunks; long phrase examples:`, longest.sort((a,b)=>b.length-a.length).slice(0,5));
});
