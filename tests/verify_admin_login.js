#!/usr/bin/env node
/**
 * 後台登入測試。伺服器在暫存資料夾啟動，Flickr 換成假的，密碼每次隨機產生。
 * Usage: node tests/verify_admin_login.js
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createAdminAuth, MAX_FAILURES, LOCK_MS } = require('../admin_auth.js');

const repo = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-login-'));
const PASSWORD = crypto.randomBytes(24).toString('base64');

for (const f of ['article_api_server.js', 'admin_auth.js']) fs.copyFileSync(path.join(repo, f), path.join(tmp, f));
fs.symlinkSync(path.join(repo, 'node_modules'), path.join(tmp, 'node_modules'));
fs.writeFileSync(path.join(tmp, 'preload.js'), `
const { OAuth } = require('oauth');
OAuth.prototype.getOAuthRequestToken = function (extra, cb) {
    require('fs').writeFileSync('callback-url', extra.oauth_callback);
    cb(null, 'request-token', 'request-secret');
};
OAuth.prototype.getOAuthAccessToken = (token, secret, verifier, cb) => cb(null, 'access', 'access-secret');
OAuth.prototype.get = (url, token, secret, cb) => cb(null, '{"stat":"ok"}');
`);

const freePort = () => new Promise(resolve => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
        const { port } = s.address();
        s.close(() => resolve(port));
    });
});

async function start(password) {
    const port = await freePort();
    const env = { PATH: process.env.PATH, PORT: String(port), FLICKR_API_KEY: 'k', FLICKR_API_SECRET: 's', FLICKR_OAUTH_TOKEN: 'saved' };
    if (password !== undefined) env.AUTH_PASSWORD = password;
    const child = spawn(process.execPath, ['-r', './preload.js', 'article_api_server.js'], { cwd: tmp, env });
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('伺服器沒有啟動')), 20000);
        child.stdout.on('data', d => { if (String(d).includes('Server running')) { clearTimeout(timer); resolve(); } });
        child.on('exit', code => { clearTimeout(timer); reject(new Error(`伺服器結束 ${code}`)); });
    });
    const call = (url, { password: p, client = '203.0.113.1', method = 'GET' } = {}) =>
        fetch(`http://127.0.0.1:${port}${url}`, {
            method,
            // Railway 送來的格式：[客戶端, 邊緣節點]
            headers: { 'X-Forwarded-For': `${client}, 198.51.100.9`, ...(p !== undefined && { Authorization: `Bearer ${p}` }) },
        });
    return { call, stop: () => child.kill() };
}

const ADMIN_ROUTES = [
    ['GET', '/api/posts'], ['GET', '/api/posts/x'], ['DELETE', '/api/posts/x.md'], ['POST', '/api/article'],
    ['PATCH', '/api/article/x/pin'], ['GET', '/api/ghosts'], ['DELETE', '/api/ghosts/x'], ['GET', '/api/auth/start'],
    ['GET', '/api/flickr/albums'], ['GET', '/api/flickr/recent'], ['GET', '/api/flickr/album/1/photos'],
];

let failed = 0;
const test = async (name, fn) => {
    try { await fn(); console.log(`✅ ${name}`); } catch (e) { failed++; console.log(`❌ ${name}：${e.message.split('\n')[0]}`); }
};

(async () => {
    await test('鎖定滿 15 分鐘後解除，登入成功會歸零', () => {
        let time = 0;
        const auth = createAdminAuth({ password: PASSWORD, now: () => time });
        const good = `Bearer ${PASSWORD}`;
        for (let i = 1; i < MAX_FAILURES; i++) assert.strictEqual(auth.check('a', 'Bearer no').status, 401);
        assert.strictEqual(auth.check('a', good).status, 200);
        for (let i = 1; i < MAX_FAILURES; i++) assert.strictEqual(auth.check('a', 'Bearer no').status, 401);
        assert.strictEqual(auth.check('a', 'Bearer no').status, 429);
        time = LOCK_MS - 1;
        assert.strictEqual(auth.check('a', good).status, 429);
        time = LOCK_MS;
        assert.strictEqual(auth.check('a', good).status, 200);
    });

    let s = await start(PASSWORD);
    await test('後台路由沒登入都是 401', async () => {
        for (const [method, url] of ADMIN_ROUTES) assert.strictEqual((await s.call(url, { method })).status, 401, `${method} ${url}`);
    });
    await test('正確的密碼可以登入', async () => {
        assert.strictEqual((await s.call('/api/posts', { password: PASSWORD })).status, 200);
        assert.strictEqual((await s.call('/api/flickr/albums', { password: PASSWORD })).status, 200);
    });
    await test('連錯 5 次鎖住這個來源，別的來源不受影響', async () => {
        const client = '203.0.113.7';
        for (let i = 1; i < 5; i++) assert.strictEqual((await s.call('/api/posts', { password: 'no', client })).status, 401);
        const fifth = await s.call('/api/posts', { password: 'no', client });
        assert.strictEqual(fifth.status, 429);
        assert.strictEqual(fifth.headers.get('retry-after'), '900');
        assert.strictEqual((await s.call('/api/posts', { password: PASSWORD, client })).status, 429);
        assert.strictEqual((await s.call('/api/posts', { password: PASSWORD, client: '203.0.113.8' })).status, 200);
    });
    await test('Flickr 轉回來：state 對才收，而且只能用一次', async () => {
        assert.strictEqual((await s.call('/api/auth/start', { password: PASSWORD })).status, 200);
        const back = new URL(fs.readFileSync(path.join(tmp, 'callback-url'), 'utf8')).pathname;
        const query = '?oauth_token=request-token&oauth_verifier=v';
        assert.strictEqual((await s.call(`/api/auth/callback/${'0'.repeat(64)}${query}`)).status, 400);
        assert.strictEqual((await s.call(`/api/auth/callback${query}`)).status, 404);
        assert.strictEqual((await s.call(back + query)).status, 200);
        assert.strictEqual((await s.call(back + query)).status, 400);
    });
    s.stop();

    for (const [label, value] of [['沒設', undefined], ['空字串', ''], ['只有空白', '  ']]) {
        await test(`AUTH_PASSWORD ${label}：後台關閉，服務照常`, async () => {
            const off = await start(value);
            try {
                assert.strictEqual((await off.call('/api/health')).status, 200);
                for (const p of [undefined, '', 'undefined', PASSWORD]) {
                    assert.strictEqual((await off.call('/api/posts', { password: p })).status, 503);
                }
            } finally { off.stop(); }
        });
    }
    await test('換密碼重新啟動後，舊的登入狀態不能用', async () => {
        const next = await start(crypto.randomBytes(24).toString('base64'));
        try { assert.strictEqual((await next.call('/api/posts', { password: PASSWORD })).status, 401); } finally { next.stop(); }
    });

    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(failed ? `後台登入測試：${failed} 項沒過` : '後台登入測試全部通過');
    process.exit(failed ? 1 : 0);
})();
