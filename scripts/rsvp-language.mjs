// Build-time morphological analysis; no dictionary is sent to readers.
import kuromoji from 'kuromoji';
import { parse } from 'parse5';
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(import.meta.url);
const graphemes = new Intl.Segmenter('ja', { granularity: 'grapheme' });
export const characters = text => [...graphemes.segment(text)].map(part => part.segment);
export function fingerprint(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}
export function storyParagraphs(html) {
  const doc = parse(html);
  function find(node) {
    if (node.attrs?.some(a => a.name === 'id' && a.value === 'story-body')) return node;
    for (const child of node.childNodes || []) { const found = find(child); if (found) return found; }
  }
  const story = find(doc);
  if (!story) throw new Error('Missing story-body');
  let text = '';
  function visit(node) {
    if (node.nodeName === '#text') { text += node.value; return; }
    if (['rt', 'rp', 'script', 'style'].includes(node.tagName) || node.attrs?.some(a => a.name === 'hidden' || a.name === 'aria-hidden' && a.value === 'true')) return;
    if (node.tagName === 'br') { text += '\n'; return; }
    const block = /^(p|div|section|blockquote|li|h[1-6])$/.test(node.tagName);
    if (block) text += '\n';
    (node.childNodes || []).forEach(visit);
    if (block) text += '\n';
  }
  visit(story);
  return text.split(/\n/).map(line => line.replace(/[\t\r ]+/g, ' ').trim()).filter(Boolean);
}
export async function createTokenizer() {
  const dicPath = path.join(path.dirname(require.resolve('kuromoji/package.json')), 'dict');
  return new Promise((resolve, reject) => kuromoji.builder({ dicPath }).build((error, tokenizer) => error ? reject(error) : resolve(tokenizer)));
}
const opens = token => token.pos_detail_1 === '括弧開' || /^[「『（【〈《〔［｛\(\[\{“‘]+$/u.test(token.surface_form);
const closes = token => token.pos_detail_1 === '括弧閉' || /^[」』）】〉》〕］｝\)\]\}”’]+$/u.test(token.surface_form);
const punctuation = token => /^[、。，．！？!?：:；;…‥]+$/u.test(token.surface_form);
function beginsPhrase(previous, token) {
  if (!previous || opens(previous)) return false;
  if (closes(token) || punctuation(token) || /^\s+$/u.test(token.surface_form)) return false;
  if (opens(token)) return true;
  if (punctuation(previous)) return true;
  if (['助詞', '助動詞'].includes(token.pos)) return false;
  if (previous.pos === '接頭詞') return false;
  if (['非自立', '接尾'].includes(token.pos_detail_1)) return false;
  if (token.pos === '形容詞' && ['ない', '無い'].includes(token.basic_form) && previous.pos === '助詞') return false;
  if (token.pos === '動詞' && token.basic_form === 'する' && ['に', 'と'].includes(previous.surface_form)) return false;
  if (token.pos === '名詞' && previous.pos === '名詞') {
    // Keep long runs such as lists of gem names at whole-word boundaries.
    if (/^[ァ-ヺー]{3,}$/u.test(previous.surface_form) && /^[ァ-ヺー]{3,}$/u.test(token.surface_form)) return true;
    return false;
  }
  if (token.pos === '動詞' && previous.pos === '名詞' && previous.pos_detail_1 === 'サ変接続' && ['する', 'できる', '出来る'].includes(token.basic_form)) return false;
  if (token.pos === '動詞' && previous.pos === '動詞' && previous.conjugated_form.startsWith('連用')) return false;
  return true;
}
export function phraseAnalysis(text, tokenizer) {
  const chars = characters(text);
  // kuromoji's dictionary lattice uses BMP offsets. Analyze one BMP placeholder
  // per extended grapheme for emoji, while keeping the original display text.
  const analysisText = chars.map(char => { const normalized = char.normalize('NFC'); return normalized.length === 1 ? normalized : '※'; }).join('');
  const tokens = tokenizer.tokenize(analysisText), boundaries = [], wordEnds = [];
  let cursor = 0, previous;
  for (const token of tokens) {
    const start = analysisText.indexOf(token.surface_form, cursor);
    if (start < cursor || analysisText.slice(cursor, start).trim()) throw new Error(`Tokenizer changed source at ${cursor}`);
    if (beginsPhrase(previous, token) && cursor) boundaries.push(start);
    cursor = start + token.surface_form.length;
    wordEnds.push(cursor); previous = token;
  }
  if (analysisText.slice(cursor).trim()) throw new Error('Tokenizer omitted source text');
  boundaries.push(chars.length);
  return { ends: [...new Set(boundaries)].filter(n => n > 0 && n <= chars.length), wordEnds: [...new Set(wordEnds)] };
}
export function analyzeParagraphs(paragraphs, tokenizer) {
  let offset = 0;
  const ends = [];
  for (const text of paragraphs) {
    const analysis = phraseAnalysis(text, tokenizer);
    ends.push(...analysis.ends.map(end => offset + end)); offset += characters(text).length;
  }
  return { version: 1, hash: fingerprint(paragraphs.join('\n')), length: offset, ends };
}
