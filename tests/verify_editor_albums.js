#!/usr/bin/env node
/**
 * 編輯功能的相簿清單走登入。伺服器在暫存資料夾啟動，Flickr 換成假的，登入值每次隨機產生。
 * Usage: node tests/verify_editor_albums.js
 */
const assert = require('assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const repo = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-albums-'));
const login = require('crypto').randomUUID();
const ROUTES = ['/api/flickr/albums', '/api/flickr/recent', '/api/flickr/album/1/photos'];

for (const f of fs.readdirSync(repo)) {
    if (/^(article_api_server|admin_auth)\.js$/.test(f)) fs.copyFileSync(path.join(repo, f), path.join(tmp, f));
}
fs.symlinkSync(path.join(repo, 'node_modules'), path.join(tmp, 'node_modules'));
fs.writeFileSync(path.join(tmp, 'preload.js'),
    `require('oauth').OAuth.prototype.get = (url, token, secret, cb) => cb(null, '{"stat":"ok"}');`);

const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => {
        const server = spawn(process.execPath, ['-r', './preload.js', 'article_api_server.js'], {
            cwd: tmp,
            env: { PATH: process.env.PATH, PORT: String(port), AUTH_PASSWORD: login, FLICKR_API_KEY: 'k', FLICKR_API_SECRET: 's', FLICKR_OAUTH_TOKEN: 't' },
        });
        const finish = code => {
            clearTimeout(timer);
            server.kill();
            fs.rmSync(tmp, { recursive: true, force: true });
            process.exit(code);
        };
        const timer = setTimeout(() => { console.error('❌ 伺服器沒有啟動'); finish(1); }, 20000);
        server.stdout.on('data', async d => {
            if (!String(d).includes('Server running')) return;
            try {
                for (const route of ROUTES) {
                    const url = `http://127.0.0.1:${port}${route}`;
                    assert.strictEqual((await fetch(url)).status, 401, `${route} 沒登入`);
                    assert.strictEqual((await fetch(url, { headers: { Authorization: `Bearer ${login}` } })).status, 200, `${route} 已登入`);
                }
                console.log('✅ 編輯功能的相簿清單走登入');
                finish(0);
            } catch (e) {
                console.error(`❌ ${e.message.split('\n')[0]}`);
                finish(1);
            }
        });
    });
});
