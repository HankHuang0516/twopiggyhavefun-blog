/**
 * Pixnet Blog Sync Server
 * 
 * 全自動部落格同步伺服器：
 * 1. 檢查 Pixnet 新文章並同步
 * 2. 提供 API 手動新增文章
 * 3. 可選擇 git push 部署
 *
 * 被載入、不帶參數執行、沒給 --sync 時都只空跑，不寫檔也不推送。
 * 用法見檔案最下面的 USAGE。預設埠號: 3456
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const cheerio = require('cheerio');
const TurndownService = require('turndown');

// ============================================
// 設定
// ============================================
const CONFIG = {
    port: process.env.PORT || 3456,
    postsDir: path.join(__dirname, 'src', 'content', 'posts'),
    syncStateFile: path.join(__dirname, 'scripts', 'last_sync.json'),
    pixnetBlogUrl: 'https://lolwarden.pixnet.net/blog',

    // 同步設定
    syncIntervalMinutes: 60,  // 每60分鐘檢查一次
    maxArticlesPerSync: 10,   // 每次最多同步10篇
    requestDelayMs: Number(process.env.SYNC_DELAY_MS ?? 1500), // 每篇之間的間隔

    // 同步時間 (24小時制)
    scheduledHour: 21,        // 晚上9點
    scheduledMinute: 0
};

// ============================================
// 分類對照表
// ============================================
const CATEGORY_MAPPING = {
    '台北美食': 'taipei-food',
    '台北景點': 'taipei-attractions',
    '新北美食': 'newtaipei-food',
    '新北市美食': 'newtaipei-food',
    '新北景點': 'newtaipei-attractions',
    '桃園美食': 'taoyuan-food',
    '桃園景點': 'taoyuan-attractions',
    '新竹美食': 'hsinchu-food',
    '新竹景點': 'hsinchu-attractions',
    '苗栗美食': 'miaoli-food',
    '苗栗景點': 'miaoli-attractions',
    '台中美食': 'taichung-food',
    '台中景點': 'taichung-attractions',
    '南投美食': 'nantou-food',
    '南投景點': 'nantou-attractions',
    '宜蘭美食': 'yilan-food',
    '宜蘭景點': 'yilan-attractions',
    '基隆美食': 'keelung-food',
    '基隆景點': 'keelung-attractions',
    '台南美食': 'tainan-food',
    '台南景點': 'tainan-attractions',
    '高雄美食': 'kaohsiung-food',
    '高雄景點': 'kaohsiung-attractions',
    '旅遊': 'travel',
    '美食': 'food',
    '親子': 'parenting',
    '生活': 'life',
    '住宿': 'hotel',
    '保健食品': 'life',
    '居家好物': 'life',
    '創作': 'life',
    'default': 'travel'
};

// --- Geocoding Helpers ---

function cleanAddress(addr) {
    if (!addr) return '';
    return addr
        .replace(/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}.*$/, '')
        .replace(/^\d{3,5}/g, '')
        .replace(/\(.*?\)/g, '')
        .replace(/（.*?）/g, '')
        .replace(/[，,、。.]+$/, '')
        .replace(/附近.*$/g, '')
        .replace(/\s+/g, '')
        .trim();
}

function geocode(address) {
    return new Promise((resolve, reject) => {
        const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(address)}&limit=1&countrycodes=tw`;
        const options = {
            headers: { 'User-Agent': 'TwoPiggyBlogSyncServer/1.0 (twopiggyhavefun@gmail.com)' }
        };
        const req = https.get(url, options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                if (res.statusCode !== 200) { resolve(null); return; }
                try {
                    const json = JSON.parse(data);
                    if (json && json.length > 0) {
                        resolve({
                            lat: parseFloat(json[0].lat),
                            lng: parseFloat(json[0].lon)
                        });
                    } else { resolve(null); }
                } catch (e) { resolve(null); }
            });
        });
        req.on('error', (e) => resolve(null));
        req.setTimeout(10000, () => req.destroy());
    });
}


// ============================================
// 工具函數
// ============================================

function log(message, type = 'INFO') {
    const timestamp = new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });
    const prefix = { INFO: '📝', SUCCESS: '✅', ERROR: '❌', SYNC: '🔄', WARN: '⚠️' };
    console.log(`[${timestamp}] ${prefix[type] || '📝'} ${message}`);
}

function normalizeCategory(category) {
    if (CATEGORY_MAPPING[category]) return CATEGORY_MAPPING[category];
    return CATEGORY_MAPPING['default'];
}

function generateSlug(date) {
    const dateStr = new Date(date).toISOString().split('T')[0].replace(/-/g, '');
    const hash = Math.random().toString(36).substring(2, 8);
    return `${dateStr}-${hash}`;
}

/**
 * HTML 轉 Markdown（完整版）
 * 保留圖片、連結、格式
 */
function htmlToMarkdown(html) {
    if (!html) return '';

    // 使用 Turndown 進行轉換
    const turndownService = new TurndownService({
        headingStyle: 'atx',
        codeBlockStyle: 'fenced',
        emDelimiter: '*'
    });

    // 保留 iframe (如 YouTube) 和 span (用於 TOC Anchor)
    turndownService.keep(['iframe', 'span']);

    // 清理無用標籤但保留內容 (如 div, span) - Turndown 預設會 unwrap 這些標籤
    // 但如果有某些特定 class 需要保留，可以在這裡設定

    let markdown = turndownService.turndown(html);

    // 後處理：修復圖片連結格式 (如果有需要)
    // Turndown 已經能很好處理 [![alt](src)](href)

    // 移除多餘空行
    markdown = markdown.replace(/\n{3,}/g, '\n\n');

    return markdown.trim();
}

// ============================================
// 同步狀態管理
// ============================================

function loadSyncState() {
    try {
        if (fs.existsSync(CONFIG.syncStateFile)) {
            return JSON.parse(fs.readFileSync(CONFIG.syncStateFile, 'utf8'));
        }
    } catch (e) {
        log('無法讀取同步狀態，建立新狀態', 'WARN');
    }
    return { syncedArticles: [], lastSyncTime: null };
}

function saveSyncState(state) {
    const dir = path.dirname(CONFIG.syncStateFile);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(CONFIG.syncStateFile, JSON.stringify(state, null, 2));
}

// ============================================
// HTTP 請求
// ============================================

function fetchUrl(url) {
    return new Promise((resolve, reject) => {
        const protocol = url.startsWith('https') ? https : http;
        const req = protocol.get(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
        }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                fetchUrl(res.headers.location).then(resolve).catch(reject);
                return;
            }
            let data = '';
            res.setEncoding('utf8');
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve(data));
        });
        req.on('error', reject);
        req.setTimeout(30000, () => { req.destroy(); reject(new Error('Timeout')); });
    });
}

// ============================================
// Pixnet 文章解析
// ============================================

function parsePixnetArticles(html) {
    const articles = [];

    try {
        // 從 Next.js JSON 中提取文章
        const postsMatch = html.match(/"posts":\s*\[([\s\S]*?)\],"blog"/);
        if (postsMatch) {
            try {
                const posts = JSON.parse('[' + postsMatch[1] + ']');
                for (const post of posts) {
                    if (post.id && post.title && post.post_url) {
                        articles.push({
                            id: String(post.id),
                            link: post.post_url,
                            title: post.title,
                            category: post.category?.name || 'travel',
                            date: post.published_at ? new Date(post.published_at * 1000).toISOString() : null,
                            tags: post.tags?.map(t => t.name) || []
                        });
                    }
                }
            } catch (e) {
                log('JSON 解析失敗，嘗試 regex', 'WARN');
            }
        }

        // Fallback: regex
        if (articles.length === 0) {
            const regex = /<a[^>]*href="(https?:\/\/lolwarden\.pixnet\.net\/blog\/posts?\/(\d+)[^"]*)"[^>]*>([^<]{10,})<\/a>/g;
            let match;
            const seen = new Set();
            while ((match = regex.exec(html)) !== null) {
                const [_, link, id, rawTitle] = match;
                const title = decodeHtml(rawTitle).trim();
                if (title && !seen.has(id) && !title.includes('繼續閱讀')) {
                    seen.add(id);
                    articles.push({
                        id, link, title,
                        category: 'travel',
                        date: null, // 列表頁沒有日期，到文章頁再抓
                        tags: []
                    });
                }
            }
        }
    } catch (e) {
        log(`解析錯誤: ${e.message}`, 'ERROR');
    }

    return articles.slice(0, CONFIG.maxArticlesPerSync);
}

/**
 * 把從 HTML 原始碼抓下來的文字還原一次（&amp; → &），不然標題會在網站上露出 &amp;
 */
function decodeHtml(text) {
    return text ? cheerio.load('')('<textarea>').html(text).text() : text;
}

/**
 * 只取這篇文章自己的標籤。
 * 頁面旁邊的「最新文章／熱門文章」也帶著各篇的標籤，所以不可以掃整頁：
 * 沒有標籤的文章會因此掛上別篇的標籤（2026-01 有 9 頁是這樣來的）。
 */
function extractOwnTags(html) {
    const $ = cheerio.load(html);
    const clean = list => [...new Set(list.map(t => (t || '').trim()).filter(Boolean))];

    // 文章底部的「文章標籤」區塊：有這個區塊就以它為準，空的就是沒有標籤
    const footer = $('.tag-container.article-keyword');
    if (footer.length > 0) {
        return clean(footer.first().find('a[data-tag]').map((i, el) => $(el).attr('data-tag')).get());
    }

    // 頁面沒有那個區塊時，用這篇的 meta keywords；沒有標籤的文章不會有這個 meta
    return clean(($('meta[name="keywords"]').first().attr('content') || '').split(','));
}

/**
 * 這篇的發表日期；抓不到就回 null，不可以用當下時間代替。
 */
function extractPublishedDate(html) {
    const $ = cheerio.load(html);
    const candidates = $('script[type="application/ld+json"]').map((i, el) => {
        try { return JSON.parse($(el).html()).datePublished; } catch (e) { return null; }
    }).get();
    candidates.push($('meta[property$="article:published_time"]').first().attr('content'));

    const found = candidates.find(d => d && !isNaN(new Date(d)));
    return found ? new Date(found).toISOString() : null;
}

/**
 * 從文章頁面提取完整內容、標籤、分類、封面圖
 * 支援 Next.js RSC (React Server Components) 格式
 * 格式參考 migrate_missing_posts.js
 */
function parseArticleContent(html) {
    const result = {
        category: '',
        tags: [],
        date: null,
        contentHtml: '',  // 保留原始 HTML
        cover: '',        // 封面圖片
        images: [],
        businessHours: null
    };

    // 1. 提取封面圖片 (從 og:image meta tag)
    const coverMatch = html.match(/<meta[^>]*property="og:image"[^>]*content="([^"]+)"/i) ||
        html.match(/<meta[^>]*content="([^"]+)"[^>]*property="og:image"/i);
    if (coverMatch) {
        result.cover = decodeHtml(coverMatch[1]);
    }

    // 2. 提取這篇文章自己的標籤
    result.tags = extractOwnTags(html);
    result.date = extractPublishedDate(html);

    // 3. 提取個人分類 (優先從 RSC 資料，保留中文原始名稱)
    const rscCategoryMatch = html.match(/\\?"category\\?":\s*\{[^{}]*?"name\\?":\s*\\?"([^"\\]+)\\?"/);
    if (rscCategoryMatch) {
        result.category = rscCategoryMatch[1].trim();
    } else {
        // Fallback: 從 HTML 連結提取
        const categoryMatch = html.match(/<a[^>]*href="[^"]*\/blog\/category\/[^"]*"[^>]*>([^<]+)<\/a>/i);
        if (categoryMatch) {
            result.category = decodeHtml(categoryMatch[1]).trim();
        }
    }

    // 5. 提取完整文章內容 (使用 Cheerio 增強版)
    let contentHtml = '';
    try {
        const $ = cheerio.load(html, { decodeEntities: false }); // 不解碼實體，保留中文

        // 優先嘗試 JSON-LD 解析 (針對 Next.js/SSR 隱藏內容)
        $('script[type="application/ld+json"]').each((i, el) => {
            if (contentHtml) return;
            try {
                const json = JSON.parse($(el).html());
                if (json['@type'] === 'BlogPosting' && json.articleBody) {
                    contentHtml = json.articleBody;
                    console.log('成功從 JSON-LD 提取文章內容 (長度: ' + contentHtml.length + ')');
                }
            } catch (e) { /* ignore */ }
        });

        if (!contentHtml) {
            // 移除多餘的 meta/script/style
            $('script').remove();
            $('style').remove();
            $('meta').remove(); // 移除 embedded meta tags (如 browser 看到的)

            // 選擇器順序: #article-content-inner, .article-content-inner, .article-content, #article-content
            const selectors = ['#article-content-inner', '.article-content-inner', '.article-content', '#article-content'];

            for (const sel of selectors) {
                if ($(sel).length > 0) {
                    // 處理 lazy-load 圖片
                    $(sel).find('img').each((i, el) => {
                        const $img = $(el);
                        const dataSrc = $img.attr('data-src') || $img.attr('data-original') || $img.attr('src');
                        if (dataSrc) $img.attr('src', dataSrc);
                    });

                    contentHtml = $(sel).html();
                    break;
                }
            }
        }

        // 統一清理提取出的內容 (特別是針對 JSON-LD 來源可能包含 style 標籤)
        if (contentHtml) {
            try {
                // 使用新的 Cheerio 實例處理片段
                const $clean = cheerio.load(contentHtml, { decodeEntities: false });
                $clean('script').remove();
                $clean('style').remove();
                $clean('meta').remove();

                // === TOC 重建邏輯 ===
                // 1. 尋找 "文章目錄" 關鍵字
                let tocFound = false;
                $clean('strong, b, p').each((i, el) => {
                    if (tocFound) return;
                    if ($clean(el).text().includes('文章目錄')) {
                        // 假設目錄在接下來的元素中，通常是 table 或連續的 p/div
                        // 策略：尋找後續出現的標題文字，並建立連結

                        // 這裡簡化處理：掃描整個文檔的 strong/h2/h3，如果是目錄中的項目，就加上 ID
                        // 由於目錄結構不固定，我們反過來：
                        // 如果看到有 "文章目錄"，我們嘗試自動為所有 h2, h3, 和特定的 strong 加上 id
                        const headers = $clean('h2, h3, strong').toArray();
                        const tocItems = [];

                        // 找出所有可能的標題並加 id
                        headers.forEach((header, index) => {
                            const $header = $clean(header);
                            const text = $header.text().trim();
                            // 排除太短或像目錄本身的標題
                            if (text.length > 2 && text !== '文章目錄' && !text.includes('文章目錄')) {
                                const id = 'toc-' + index;


                                // 改用 span anchor, 因為 Turndown 可能會吃掉 ID
                                // 只要前面沒有我們自家的 toc-anchor 就加上去
                                if ($header.prev('span.toc-anchor').length === 0) {

                                    // 改用 span anchor, 並加上零寬空格避免 Turndown 將其視為空標籤而移除
                                    $header.before(`<span id="${id}" class="toc-anchor">&#x200B;</span>`);

                                    // 嘗試在目錄區域找到這段文字並做連結
                                    // 針對 Pixnet 常見結構 (Table 下的 td)
                                    $clean('td').each((j, td) => {
                                        const $td = $clean(td);
                                        if ($td.text().trim() === text) {
                                            // 檢查是否已經有連結，如果有則更新 href，避免嵌套
                                            const $existingLink = $td.find('a');
                                            if ($existingLink.length > 0) {
                                                $existingLink.attr('href', `#${id}`);
                                            } else {
                                                $td.html(`<a href="#${id}">${$td.html()}</a>`);
                                            }
                                        }
                                    });

                                    // 針對非 Table 結構 (純文字段落)
                                    $clean('p').each((k, p) => {
                                        const $p = $clean(p);
                                        if ($p.text().trim() === text && $p[0] !== header) {
                                            // 檢查是否已經有連結，如果有則更新 href，避免嵌套
                                            const $existingLink = $p.find('a');
                                            if ($existingLink.length > 0) {
                                                $existingLink.attr('href', `#${id}`);
                                            } else {
                                                $p.html(`<a href="#${id}">${$p.html()}</a>`);
                                            }
                                        }
                                    });
                                }
                            }
                        });
                        tocFound = true;
                    }
                });
                // ===================

                // 嘗試獲取 body 內容，如果沒有 body (片段)，則取 root
                const cleaned = $clean('body').html() || $clean.html();
                if (cleaned) contentHtml = cleaned;
            } catch (e) {
                console.log('Cleanup failed, using original content');
            }
        }

    } catch (e) {
        log(`Cheerio 解析內容失敗: ${e.message}`, 'WARN');
    }

    // Fallback: 如果 Cheerio 失敗，嘗試 Regex
    if (!contentHtml) {
        // ... (Original Regex Fallback if needed, or just leave empty)
        const innerMatch = html.match(/<div[^>]*id="article-content-inner"[^>]*>([\s\S]*?)<\/div>\s*<div[^>]*class="[^"]*article/i);
        if (innerMatch) contentHtml = innerMatch[1];
    }

    result.contentHtml = contentHtml; // Update result



    // 6. 如果沒有封面圖，從內容中取第一張圖
    if (!result.cover && contentHtml) {
        const firstImgMatch = contentHtml.match(/<img[^>]*src="([^"]+)"/i);
        if (firstImgMatch) {
            result.cover = decodeHtml(firstImgMatch[1]);
        }
    }

    // 7. 提取圖片 URLs
    const imgRegex = /<img[^>]*src=["']([^"']+)["'][^>]*>/gi;
    let imgMatch;
    while ((imgMatch = imgRegex.exec(contentHtml)) !== null) {
        const src = imgMatch[1];
        if (src && !src.includes('data:') && !src.includes('pixel')) {
            result.images.push(src);
        }
    }

    // 8. 保留原始 HTML（不做 Markdown 轉換）
    result.contentHtml = contentHtml;

    // 9. 提取營業時間（可選）
    const hoursMatch = contentHtml.match(/營業時間[：:]\s*([^\n<]+)/);
    if (hoursMatch) {
        result.businessHours = decodeHtml(hoursMatch[1]).trim();
    }

    // 10. 提取地址
    const addressMatch = html.match(/(?:地址|店址|地點|位置|Add|Address)[：:]\s*([^<>\n\r]+)/i);
    if (addressMatch) {
        let addr = cleanAddress(decodeHtml(addressMatch[1]));
        if (addr.length >= 3 && addr.length <= 100 && !/^\d+\./.test(addr)) {
            result.address = addr;
        }
    }

    return result;
}

// ============================================
// 文章建立
// ============================================

/**
 * 建立文章 Markdown 檔案
 */
function createArticle(data) {
    const { id, title, contentHtml, link, date, category, tags = [], cover = '', businessHours = null, address = null, lat = null, lng = null } = data;

    if (!title || !link) {
        return { success: false, error: '缺少必填欄位' };
    }
    if (!date || isNaN(new Date(date))) {
        return { success: false, error: '缺少發表日期或格式不對' };
    }

    const tagList = typeof tags === 'string'
        ? tags.split(',').map(t => t.trim()).filter(t => t)
        : Array.isArray(tags) ? tags : [];

    const formattedDate = new Date(date).toISOString();

    // Deterministic filename for Pixnet sync
    let filename;
    let slug;

    if (id) {
        slug = id;
        filename = `${id}.md`;
    } else {
        slug = generateSlug(date);
        filename = `${slug}.md`;
    }

    // 使用與 migrate_missing_posts.js 相同的 frontmatter 格式
    const frontmatter = [
        '---',
        `title: ${JSON.stringify(title)}`,
        `date: "${formattedDate}"`,
        `cover: ${JSON.stringify(cover || '')}`,
        `tags: ${JSON.stringify(tagList)}`,
        `originalUrl: "${link}"`,
        `businessHours: ${businessHours ? JSON.stringify(businessHours) : 'null'}`,
        `category: ${JSON.stringify(category || '')}`,
        address ? `address: ${JSON.stringify(address)}` : null,
        lat ? `lat: ${lat}` : null,
        lng ? `lng: ${lng}` : null,
        '---'
    ].filter(Boolean).join('\n');

    const fileContent = `${frontmatter}\n\n${contentHtml || ''}`;

    if (!fs.existsSync(CONFIG.postsDir)) {
        fs.mkdirSync(CONFIG.postsDir, { recursive: true });
    }

    const filepath = path.join(CONFIG.postsDir, filename);
    fs.writeFileSync(filepath, fileContent, 'utf8');

    return { success: true, file: filename, path: filepath, slug, category, title };
}

// ============================================
// Pixnet 同步
// ============================================

/**
 * 預設只空跑：讀痞客邦、列出會新增哪些文章，不寫檔也不推送。
 * write：真的寫進文章目錄；push：寫完再 commit 並推上去（要跟 write 一起給）。
 */
async function syncArticles({ write = false, push = false } = {}) {
    log(write ? '開始同步 Pixnet 文章...' : '空跑：只列出會新增的文章，不寫檔也不推送', 'SYNC');

    const state = loadSyncState();
    const syncedIds = new Set(state.syncedArticles);

    try {
        const html = await fetchUrl(CONFIG.pixnetBlogUrl);
        const articles = parsePixnetArticles(html);
        log(`找到 ${articles.length} 篇文章`, 'INFO');

        const newArticles = articles.filter(a => !syncedIds.has(a.id));
        log(`新文章: ${newArticles.length} 篇`, 'INFO');

        // 先把每一篇都讀完、檢查完，再開始寫檔
        const ready = [];
        const missingDates = [];
        for (const article of newArticles) {
            try {
                const articleHtml = await fetchUrl(article.link);

                // 檢查是否受密碼保護
                if (articleHtml.includes('此文章受密碼保護') || articleHtml.includes('請輸入密碼以查看內容') || /input\s+type=["']password["']/i.test(articleHtml)) {
                    log(`跳過受密碼保護的文章: ${article.title}`, 'WARN');
                    // 標記為已同步以免重複檢查
                    state.syncedArticles.push(article.id);
                    continue;
                }

                const contentInfo = parseArticleContent(articleHtml);
                const date = contentInfo.date || article.date;
                if (!date) {
                    missingDates.push(article);
                    continue;
                }
                ready.push({ ...article, date, contentInfo });
                log(`${write ? '準備新增' : '會新增'}: ${date.slice(0, 10)} ${article.title}`, 'INFO');

                // 延遲避免請求過快
                await new Promise(r => setTimeout(r, CONFIG.requestDelayMs));
            } catch (err) {
                log(`讀取失敗: ${article.title}（${err.message}）`, 'ERROR');
            }
        }

        if (missingDates.length > 0) {
            // 用當下時間代替會讓舊文章全部排到最前面，所以整批停下，一篇都不寫
            missingDates.forEach(a => log(`抓不到日期: ${a.title} ${a.link}`, 'ERROR'));
            throw new Error(`有 ${missingDates.length} 篇抓不到發表日期，已停下，沒有寫入任何文章`);
        }

        if (!write) {
            return { dryRun: true, synced: 0, wouldSync: ready.length, total: articles.length };
        }

        let successCount = 0;
        for (const { contentInfo, ...article } of ready) {
            try {
                // Geocode
                let coords = null;
                if (contentInfo.address) {
                    try {
                        await new Promise(r => setTimeout(r, 1200));
                        coords = await geocode(contentInfo.address);
                    } catch (e) { /* ignore */ }
                }

                const result = createArticle({
                    id: article.id, // Pass ID for filename
                    title: article.title,
                    contentHtml: htmlToMarkdown(contentInfo.contentHtml), // Pass MD instead of HTML
                    link: article.link,
                    date: article.date,
                    category: contentInfo.category || article.category,
                    tags: contentInfo.tags.length > 0 ? contentInfo.tags : article.tags,
                    cover: contentInfo.cover,
                    businessHours: contentInfo.businessHours,
                    address: contentInfo.address,
                    lat: coords ? coords.lat : null,
                    lng: coords ? coords.lng : null
                });
                if (!result.success) throw new Error(result.error);

                log(`已建立: ${result.file}`, 'SUCCESS');
                state.syncedArticles.push(article.id);
                successCount++;
            } catch (err) {
                log(`處理失敗: ${article.title}（${err.message}）`, 'ERROR');
            }
        }

        state.lastSyncTime = new Date().toISOString();
        saveSyncState(state);

        log(`同步完成！成功 ${successCount} 篇`, 'SUCCESS');

        if (push && successCount > 0) {
            await triggerDeploy();
        }

        return { dryRun: false, synced: successCount, total: articles.length };

    } catch (err) {
        log(`同步失敗: ${err.message}`, 'ERROR');
        throw err;
    }
}

async function triggerDeploy() {
    log('觸發部署...', 'SYNC');
    return new Promise((resolve) => {
        const commands = 'git add src/content/posts scripts/last_sync.json && git commit -m "Auto sync from Pixnet" && git push';
        exec(commands, { cwd: __dirname }, (error, stdout, stderr) => {
            if (error) {
                log(`部署失敗: ${stderr || error.message}`, 'ERROR');
            } else {
                log('部署成功！', 'SUCCESS');
            }
            resolve();
        });
    });
}

// ============================================
// 排程器
// ============================================

function startScheduler(options) {
    // 每分鐘檢查是否到同步時間
    setInterval(() => {
        const now = new Date();
        const hours = now.getHours();
        const minutes = now.getMinutes();

        if (hours === CONFIG.scheduledHour && minutes === CONFIG.scheduledMinute) {
            syncArticles(options).catch(err => log(`定時同步失敗: ${err.message}`, 'ERROR'));
        }
    }, 60 * 1000);

    log(`排程已設定: 每天 ${CONFIG.scheduledHour}:${String(CONFIG.scheduledMinute).padStart(2, '0')} 自動同步`, 'INFO');

    // 也可以設定固定間隔同步
    if (CONFIG.syncIntervalMinutes > 0) {
        setInterval(() => {
            syncArticles(options).catch(err => log(`定時同步失敗: ${err.message}`, 'ERROR'));
        }, CONFIG.syncIntervalMinutes * 60 * 1000);

        log(`間隔同步: 每 ${CONFIG.syncIntervalMinutes} 分鐘`, 'INFO');
    }
}

// ============================================
// HTTP 伺服器
// ============================================

function setCorsHeaders(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res, statusCode, data) {
    res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data, null, 2));
}

function parseBody(req) {
    return new Promise((resolve, reject) => {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
            try { resolve(body ? JSON.parse(body) : {}); }
            catch (e) { reject(new Error('Invalid JSON')); }
        });
        req.on('error', reject);
    });
}

const server = http.createServer(async (req, res) => {
    setCorsHeaders(res);

    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }

    const url = req.url.split('?')[0];
    log(`${req.method} ${url}`, 'INFO');

    // 健康檢查
    if (url === '/api/health' && req.method === 'GET') {
        const state = loadSyncState();
        sendJson(res, 200, {
            status: 'ok',
            lastSync: state.lastSyncTime,
            syncedCount: state.syncedArticles.length,
            timestamp: new Date().toISOString()
        });
        return;
    }

    // 手動新增文章
    if (url === '/api/article' && req.method === 'POST') {
        try {
            const data = await parseBody(req);
            const result = createArticle(data);
            sendJson(res, result.success ? 200 : 400, result);
        } catch (err) {
            sendJson(res, 500, { success: false, error: err.message });
        }
        return;
    }

    // 手動觸發同步
    if (url === '/api/sync' && req.method === 'POST') {
        try {
            const result = await syncArticles(serverOptions);
            sendJson(res, 200, { success: true, ...result });
        } catch (err) {
            sendJson(res, 500, { success: false, error: err.message });
        }
        return;
    }

    // 查看同步狀態
    if (url === '/api/status' && req.method === 'GET') {
        const state = loadSyncState();
        sendJson(res, 200, state);
        return;
    }

    sendJson(res, 404, { error: 'Not found' });
});


// ============================================
// 啟動
// ============================================

// 伺服器啟動時給的參數；沒給 --sync 的話，/api/sync 也只空跑
let serverOptions = {};

function startServer(options = {}) {
    serverOptions = options;
    server.listen(CONFIG.port, () => {
        console.log('');
        console.log('='.repeat(55));
        console.log('🚀 Pixnet Blog Sync Server (Full Content Edition)');
        console.log('='.repeat(55));
        console.log(`📡 伺服器: http://localhost:${CONFIG.port}`);
        console.log(`📁 文章目錄: ${CONFIG.postsDir}`);
        console.log('');
        console.log('可用 API:');
        console.log(`  GET  /api/health   - 健康檢查`);
        console.log(`  GET  /api/status   - 同步狀態`);
        console.log(`  POST /api/article  - 手動新增文章`);
        console.log(`  POST /api/sync     - 手動觸發同步`);
        console.log('');
        console.log('='.repeat(55));

        if (!options.write) {
            log('沒有帶 --sync：不會定時同步，/api/sync 只空跑', 'INFO');
            return;
        }

        // 啟動排程
        startScheduler(options);

        // 啟動時立即執行一次同步
        log('啟動時執行同步...', 'SYNC');
        syncArticles(options).catch(err => log(`啟動同步失敗: ${err.message}`, 'ERROR'));
    });
}

const USAGE = `用法：
  node blog_sync_server.js                 空跑：列出會新增的文章，不寫檔、不推送
  node blog_sync_server.js --sync          真的寫進文章目錄，不推送
  node blog_sync_server.js --sync --push   寫完再推上 GitHub（會直接發布）
  node blog_sync_server.js --serve         啟動伺服器；加上 --sync／--push 才會定時同步`;

if (require.main === module) {
    const args = process.argv.slice(2);
    const options = { write: args.includes('--sync'), push: args.includes('--push') };
    const unknown = args.filter(a => !['--sync', '--push', '--serve'].includes(a));

    if (unknown.length > 0 || (options.push && !options.write)) {
        console.error(unknown.length > 0 ? `看不懂的參數: ${unknown.join(' ')}` : '--push 要跟 --sync 一起用');
        console.error(USAGE);
        process.exit(2);
    } else if (args.includes('--serve')) {
        startServer(options);
    } else {
        console.log(USAGE + '\n');
        syncArticles(options)
            .then(result => {
                console.log('結果:', result);
                process.exit(0);
            })
            .catch(() => process.exit(1));
    }
} else {
    module.exports = { syncArticles, startServer, parsePixnetArticles, parseArticleContent };
}
