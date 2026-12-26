#!/usr/bin/env node
/**
 * 內部標籤不顯示、舊分類頁會轉址、閱讀時間只算讀得到的字。
 * Usage: node tests/verify_post_display.mjs
 */
import assert from 'node:assert';
import fs from 'node:fs';
import { visibleTags, internalTagRedirects, duplicatePostRedirects, DUPLICATE_POSTS, readingStats } from '../src/utils/posts.mjs';

assert.deepStrictEqual(visibleTags(['pixnet', '台北', 'Unread', '住宿']), ['台北', '住宿']);
assert.deepStrictEqual(visibleTags(['請點這', 'FB粉絲團', '網路購物網', '開箱']), ['開箱']);
assert.strictEqual(visibleTags(undefined), undefined);

assert.strictEqual(internalTagRedirects['/category/pixnet'], '/');
assert.strictEqual(internalTagRedirects['/category/pixnet/64'], '/');
assert.strictEqual(internalTagRedirects['/category/unread/59'], '/');
assert.strictEqual(internalTagRedirects['/category/fb粉絲團'], '/');
assert.strictEqual(Object.keys(internalTagRedirects).length, 64 + 59 + 3);

const postFile = id => new URL(`../src/content/posts/${id}.md`, import.meta.url);
for (const [old, current] of Object.entries(DUPLICATE_POSTS)) {
    assert.ok(fs.existsSync(postFile(old)) && fs.existsSync(postFile(current)), `${old} 或 ${current} 不見了`);
}
assert.strictEqual(duplicatePostRedirects['/posts/225105183'], '/posts/12225105183');

const words = text => readingStats(text).words;
assert.strictEqual(words('今天去吃飯，很好吃。'), 8);
assert.strictEqual(words('<p style="color: red">好<img src="https://a.tw/很長的檔名.jpg" alt="a > b">吃</p>&nbsp;'), 2);
assert.strictEqual(words('![照片說明](https://a.tw/1.jpg) [官網](https://a.tw/x) https://a.tw/abc?x=1好吃'), 4);
assert.strictEqual(words("SHARP AQUOS wish5s 開箱"), 5);
assert.strictEqual(readingStats('').minutes, 1);
assert.strictEqual(readingStats('字'.repeat(400)).minutes, 1);
assert.strictEqual(readingStats('字'.repeat(401)).minutes, 2);
console.log('✅ 標籤顯示與閱讀時間檢查通過');
