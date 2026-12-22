import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const tracker = /\bumami\.(?:is|cloud|dev)\b|\bdata-website-id\b|\bumami\.disabled\b|\bwindow\.umami\b/i;

test('公開ページと配信ファイルに旧アクセス解析の設定が含まれない', async () => {
  const files = await fs.readdir(root, { withFileTypes: true });
  for (const directory of ['activity', 'assets', 'works']) {
    files.push(...await fs.readdir(path.join(root, directory), { recursive: true, withFileTypes: true }));
  }
  for (const file of files) {
    if (!file.isFile() || !/\.(?:html|js|mjs|css|xml|json)$/i.test(file.name)) continue;
    const filename = path.join(file.parentPath, file.name);
    const relative = path.relative(root, filename);
    assert.notEqual(file.name, 'analytics-settings.html', relative);
    assert.doesNotMatch(await fs.readFile(filename, 'utf8'), tracker, relative);
  }
});
