/**
 * 後台登入檢查。
 *
 * 密碼只從環境變數 AUTH_PASSWORD 來；沒設定時後台關閉，其他功能照常。
 * 同一個來源連錯 5 次，15 分鐘內不再受理（記在記憶體，重新啟動就歸零）。
 */
const crypto = require('crypto');

const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;

const digest = text => crypto.createHash('sha256').update(text).digest();

function createAdminAuth({ password, now = Date.now }) {
    const expected = (password || '').trim() ? digest(password.trim()) : null;
    const failures = new Map(); // 來源 → { count, until }

    function check(source, authorization) {
        if (!expected) return { status: 503, error: '後台目前關閉' };

        const time = now();
        for (const [key, f] of failures) {
            if (f.until <= time) failures.delete(key);
        }

        const record = failures.get(source);
        if (record && record.count >= MAX_FAILURES) return locked(record.until - time);

        // 沒帶登入資料不算一次嘗試
        const given = /^Bearer (.+)$/.exec(authorization || '');
        if (!given) return { status: 401, error: 'Unauthorized' };

        if (crypto.timingSafeEqual(digest(given[1].trim()), expected)) {
            failures.delete(source);
            return { status: 200 };
        }

        const count = (record ? record.count : 0) + 1;
        failures.set(source, { count, until: time + LOCK_MS });
        return count >= MAX_FAILURES ? locked(LOCK_MS) : { status: 401, error: 'Unauthorized' };
    }

    const locked = ms => ({
        status: 429,
        error: `登入錯誤次數過多，請 ${Math.ceil(ms / 60000)} 分鐘後再試`,
        retryAfter: Math.ceil(ms / 1000),
    });

    /** Express middleware */
    function requireAdmin(req, res, next) {
        const result = check(req.ip, req.headers.authorization);
        if (result.status === 200) return next();
        if (result.retryAfter) res.set('Retry-After', String(result.retryAfter));
        res.status(result.status).json({ error: result.error });
    }

    return { check, requireAdmin, enabled: !!expected };
}

module.exports = { createAdminAuth, MAX_FAILURES, LOCK_MS };
