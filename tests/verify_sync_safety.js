#!/usr/bin/env node
/**
 * 同步程式的安全測試：沒有明確帶參數，就不可以寫檔或推送。
 *
 * 2026-12-26 有人為了測試載入舊版，它一載入就同步並推上正式站。
 * 這裡把程式複製到暫存資料夾、網路換成假資料、git 換成只記錄的假指令，
 * 所以就算程式真的想推送，也碰不到這個 repo。
 *
 * Usage: node tests/verify_sync_safety.js [要測的 blog_sync_server.js]
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const repo = path.join(__dirname, '..');
const target = path.resolve(process.argv[2] || path.join(repo, 'blog_sync_server.js'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-safety-'));

const page = date => `<title>文章</title>${date ? `<script type="application/ld+json">{"@type":"BlogPosting","datePublished":"${date}"}</script>` : ''}
<div class="article-content-inner"><p>內文</p></div><div class="tag-container article-keyword"></div>`;
const link = (id, title) => `<a href="https://lolwarden.pixnet.net/blog/posts/${id}">${title}</a>`;
const LIST = link(1, '第一篇測試文章的完整標題') + link(2, '第二篇測試文章的完整標題');

const preload = path.join(tmp, 'preload.js');
fs.writeFileSync(preload, `
const { Readable } = require('stream');
const pages = JSON.parse(process.env.FAKE_PAGES);
const get = (url, opts, cb) => {
    if (typeof opts === 'function') cb = opts;
    const body = pages[typeof url === 'string' ? url : 'geocode'] || '[]';
    const res = Readable.from([body]);
    res.statusCode = 200; res.headers = {}; res.setEncoding = () => {};
    setImmediate(() => cb(res));
    return { on() { return this; }, setTimeout() {}, destroy() {}, end() {} };
};
require('https').get = get; require('http').get = get; require('https').request = get;
// 不真的開埠；跑夠久讓「一啟動就同步」的寫法現形，再自己結束
require('http').Server.prototype.listen = function (port, cb) {
    setImmediate(cb); setTimeout(() => process.exit(0), 6000); return this;
};
`);

let n = 0;
function run(args, { missingDate = false, code = null } = {}) {
    const dir = path.join(tmp, `case-${++n}`);
    const posts = path.join(dir, 'src', 'content', 'posts');
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(posts, { recursive: true });
    fs.mkdirSync(path.join(dir, 'scripts'));
    fs.mkdirSync(bin);
    fs.copyFileSync(target, path.join(dir, 'blog_sync_server.js'));
    fs.symlinkSync(path.join(repo, 'node_modules'), path.join(dir, 'node_modules'));
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho "$@" >> "${dir}/git-calls"\n`, { mode: 0o755 });

    const r = spawnSync(process.execPath, ['-r', preload, ...(code ? ['-e', code] : ['blog_sync_server.js', ...args])], {
        cwd: dir, encoding: 'utf8', timeout: 60000,
        env: {
            PATH: `${bin}:/usr/bin:/bin`,
            SYNC_DELAY_MS: '0',
            FAKE_PAGES: JSON.stringify({
                'https://lolwarden.pixnet.net/blog': LIST,
                'https://lolwarden.pixnet.net/blog/posts/1': page('2025-10-23T12:27:32+08:00'),
                'https://lolwarden.pixnet.net/blog/posts/2': page(missingDate ? null : '2025-11-05T15:25:21+08:00'),
            }),
        },
    });
    const calls = path.join(dir, 'git-calls');
    return {
        status: r.status,
        out: r.stdout + r.stderr,
        files: fs.readdirSync(posts).sort(),
        read: f => fs.readFileSync(path.join(posts, f), 'utf8'),
        stateSaved: fs.existsSync(path.join(dir, 'scripts', 'last_sync.json')),
        git: fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n') : [],
    };
}

const untouched = r => {
    assert.deepStrictEqual(r.git, [], '不可以叫 git');
    assert.deepStrictEqual(r.files, [], '不可以寫文章');
    assert.strictEqual(r.stateSaved, false, '不可以改同步紀錄');
};

let failed = 0;
const test = (name, fn) => {
    try { fn(); console.log(`✅ ${name}`); } catch (e) { failed++; console.log(`❌ ${name}：${e.message.split('\n')[0]}`); }
};

try {
    test('只載入：什麼都不做', () => untouched(run([], { code: "require('./blog_sync_server.js')" })));
    test('載入後直接呼叫 syncArticles()：只空跑', () =>
        untouched(run([], { code: "require('./blog_sync_server.js').syncArticles()" })));
    test('不帶參數執行：只空跑，列出會新增的文章', () => {
        const r = run([]);
        untouched(r);
        assert.strictEqual(r.status, 0);
        assert.match(r.out, /會新增: 2025-10-23 第一篇/);
    });
    test('--serve 沒帶 --sync：不同步', () => untouched(run(['--serve'])));
    test('--push 單獨給、舊的 sync 參數：拒絕執行', () => {
        for (const args of [['--push'], ['sync']]) {
            const r = run(args);
            untouched(r);
            assert.strictEqual(r.status, 2);
        }
    });
    test('--sync：寫檔、用原文日期、不推送', () => {
        const r = run(['--sync']);
        assert.deepStrictEqual(r.files, ['1.md', '2.md']);
        assert.match(r.read('1.md'), /^date: "2025-10-23T04:27:32\.000Z"$/m);
        assert.deepStrictEqual(r.git, []);
    });
    test('--sync --push：寫檔後才推送，只加文章和同步紀錄', () => {
        const r = run(['--sync', '--push']);
        assert.strictEqual(r.files.length, 2);
        assert.strictEqual(r.git[0], 'add src/content/posts scripts/last_sync.json');
        assert.strictEqual(r.git[r.git.length - 1], 'push');
    });
    test('有一篇抓不到日期：整批停下並列出那篇', () => {
        const r = run(['--sync', '--push'], { missingDate: true });
        untouched(r);
        assert.strictEqual(r.status, 1);
        assert.match(r.out, /抓不到日期: 第二篇/);
    });
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `同步安全測試：${failed} 項沒過` : '同步安全測試全部通過');
process.exit(failed ? 1 : 0);
