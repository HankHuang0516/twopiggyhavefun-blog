#!/usr/bin/env node
/**
 * 圖片網址檢查，以及全部文章裡沒有把嵌入碼當成圖片網址的。
 * Usage: node tests/verify_image_urls.mjs
 */
import assert from 'node:assert';
import fs from 'node:fs';
import { cleanImageUrl, cleanImageTags, rehypeCleanImages, removeDeadImages } from '../src/utils/images.mjs';

const photo = 'https://live.staticflickr.com/1/2_h.jpg';
const embed = `<a data-flickr-embed="true" href="https://www.flickr.com/photos/x/2/" title="t"><img src="${photo}" width="7" height="9" alt="t"/></a>`;
const escaped = embed.replaceAll('"', '&quot;');

assert.strictEqual(cleanImageUrl(photo), photo);
assert.strictEqual(cleanImageUrl('/images/a.jpg'), '/images/a.jpg');
assert.strictEqual(cleanImageUrl(embed), photo);
for (const bad of [undefined, '', '無標題', '<a href="https://x.tw">x</a>', 'javascript:alert(1)']) {
    assert.strictEqual(cleanImageUrl(bad), undefined);
}

const good = `<p>前<img src="${photo}?a=1&amp;b=2" alt="a > b" width="300"><img src='/a.jpg'/>後</p>`;
assert.strictEqual(cleanImageTags(good), good);
assert.strictEqual(cleanImageTags(embed), embed);
assert.strictEqual(cleanImageTags(`<p><img src="${escaped}" alt="" width="300"></p>`), `<p><img src="${photo}" alt="" width="300"></p>`);
assert.strictEqual(cleanImageTags('<p>前<img src="無標題" alt="">後</p>'), '<p>前後</p>');

for (const p of ['https:', 'http:', '']) {
    assert.strictEqual(cleanImageTags(`<span>好吃<img src="${p}//s.pixfs.net/a/038.gif" alt="x > y">喔</span>`), '<span>好吃喔</span>');
}
const otherHosts = '<img src="https://pimg.1px.tw/s.pixfs.net/a.jpg"><img src="https://panel.pixfs.net/a.gif">';
assert.strictEqual(cleanImageTags(otherHosts), otherHosts);

const img = src => ({ type: 'element', tagName: 'img', properties: { src }, children: [] });
const tree = { type: 'root', children: [img(`${photo}?p=100%`), img(encodeURI(embed)), img('%E0%A4%A'), { type: 'raw', value: `<img src="${escaped}">` }] };
rehypeCleanImages()(tree);
assert.deepStrictEqual(tree.children.map(n => n.value || n.properties.src), [`${photo}?p=100%`, photo, `<img src="${photo}">`]);

const posts = new URL('../src/content/posts/', import.meta.url);
const broken = fs.readdirSync(posts).filter(f => f.endsWith('.md')).filter(f => {
    const text = removeDeadImages(fs.readFileSync(new URL(f, posts), 'utf8'));
    return cleanImageTags(text) !== text;
});
assert.deepStrictEqual(broken, [], `圖片網址不對的文章: ${broken.join(', ')}`);
console.log('✅ 圖片網址檢查通過');
