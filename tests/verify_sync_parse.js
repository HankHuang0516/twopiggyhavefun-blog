#!/usr/bin/env node
/**
 * 同步程式的解析測試：只餵存好的頁面，不連網、不同步。
 *
 * article_debug.html 是 2026-01 從痞客邦存下來的真實頁面，旁邊的文章列表帶著別篇的標籤。
 *
 * Usage: node tests/verify_sync_parse.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { parsePixnetArticles, parseArticleContent } = require('../blog_sync_server.js');

const log = console.log;
const tagsOf = html => {
    console.log = () => {};
    try { return parseArticleContent(html).tags; } finally { console.log = log; }
};
const test = (name, fn) => { fn(); log(`✅ ${name}`); };

const january = fs.readFileSync(path.join(__dirname, '..', 'article_debug.html'), 'utf8');
const ownTags = ['AI', '開源', 'API', '願望清單', 'Typescript', 'React', '全端開發', '開發者工具'];

// 同一頁拿掉這篇自己的標籤，就是「沒有標籤的文章」；旁邊列表原封不動
const januaryUntagged = january
    .replace(/<meta name="keywords"[^>]*>/g, '')
    .replace(/<a [^>]*data-tag="[^"]*"[^>]*>.*?<\/a>/g, '')
    .replace(/(\\"secondaryChannel\\":\{[^{}]*\},\\"tags\\":)\[[^\]]*\]/, '$1[]');

const page = tags => `<title>文章</title>
<div class="tag-container-parent"><div class="tag-container article-keyword" data-version="a">${
    tags.map(t => `<a class="tag" href="https://lolwarden.pixnet.net/blog?tagId=1" data-tag="${t}"><span>${t}</span></a>`).join('')
}</div></div>
<aside><a class="tag" data-tag="別篇的標籤">別篇的標籤</a><a href="https://lolwarden.pixnet.net/blog/tag/1">別篇的標籤</a></aside>`;

test('一月的頁面：抓到這篇自己的標籤', () => assert.deepStrictEqual(tagsOf(january), ownTags));
test('一月的頁面：沒有標籤的文章不會掛上別篇的標籤', () => {
    assert.notStrictEqual(januaryUntagged, january);
    assert.ok(januaryUntagged.includes('阪前鐵板燒'), '樣本裡要有別篇的標籤才測得出來');
    assert.deepStrictEqual(tagsOf(januaryUntagged), []);
});
test('現在的頁面：有標籤就抓到', () =>
    assert.deepStrictEqual(tagsOf(page(['阪前鐵板燒', '甜點&amp;飲料'])), ['阪前鐵板燒', '甜點&飲料']));
test('現在的頁面：標籤區塊是空的就是沒有標籤', () => assert.deepStrictEqual(tagsOf(page([])), []));
test('列表標題的 &amp; 還原成 &，空白標題略過', () => {
    const list = parsePixnetArticles(january);
    const beetle = list.find(a => a.title.includes('甲蟲秘境'));
    assert.ok(beetle && beetle.title.includes('親子&寵物'), beetle && beetle.title);
    assert.ok(list.every(a => a.title && !/&(amp|nbsp|lt|gt|quot|#\d+);/.test(a.title)));
    assert.deepStrictEqual(
        parsePixnetArticles('<a href="https://lolwarden.pixnet.net/blog/posts/1">&nbsp;&nbsp;</a>'), []);
});
test('日期取自原文，抓不到就是 null', () => {
    const dateOf = html => { console.log = () => {}; try { return parseArticleContent(html).date; } finally { console.log = log; } };
    assert.strictEqual(dateOf(january), '2026-01-23T05:27:10.000Z');
    assert.strictEqual(dateOf(page([])), null);
});
log('同步解析測試全部通過');
