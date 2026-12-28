/**
 * 圖片網址檢查：有時候整段 Flickr 嵌入碼會被貼進圖片網址欄，頁面就會出現壞圖。
 * 能從嵌入碼取出圖片網址就用那個，取不到就不輸出這張圖。
 */
const ENTITIES = { '&quot;': '"', '&#34;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>', '&amp;': '&' };
const decode = text => text.replace(/&(?:quot|#34|#39|lt|gt|amp);/g, e => ENTITIES[e]);

/** 痞客邦已停用的舊表情圖主機，上面的圖全部連不到 */
const DEAD_IMAGE = /^(?:https?:)?\/\/s\.pixfs\.net\//i;

/** 可以用的圖片網址；不是網址或主機已停用就回 undefined */
export function cleanImageUrl(value) {
    const url = (value || '').trim();
    const embedded = /<img[^>]*?\ssrc=["']([^"']+)["']/i.exec(decode(url))?.[1];
    const candidate = embedded || url;
    if (DEAD_IMAGE.test(candidate)) return undefined;
    return /^(https?:\/\/|\/|data:image\/)[^\s<>"]+$/i.test(candidate) ? candidate : undefined;
}

// 屬性值裡可能有 >，所以要整個屬性一起比對
const IMG_TAG = /<img(?:\s+[^\s"'<>=/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*\s*\/?>/gi;
const SRC = /(\ssrc\s*=\s*)("[^"]*"|'[^']*'|[^\s"'<>]+)/i;

const srcOf = tag => SRC.exec(tag)?.[2].replace(/^["']|["']$/g, '').trim();

/** 只拿掉停用主機的 <img> */
export const removeDeadImages = html => html.replace(IMG_TAG, tag => (DEAD_IMAGE.test(srcOf(tag)) ? '' : tag));

/** 修正一段 HTML 裡的 <img>；正常的標籤原封不動 */
export function cleanImageTags(html) {
    return html.replace(IMG_TAG, tag => {
        const src = srcOf(tag);
        if (src === undefined) return tag;
        const url = cleanImageUrl(src);
        if (url === src) return tag;
        return url ? tag.replace(SRC, (_, name) => `${name}"${url}"`) : '';
    });
}

/** 文章內文用的 rehype 外掛：Markdown 圖片和直接寫的 HTML 都檢查 */
export function rehypeCleanImages() {
    const visit = node => {
        if (!node.children) return;
        node.children = node.children.filter(child => {
            if (child.type === 'raw') child.value = cleanImageTags(child.value);
            if (child.type === 'element' && child.tagName === 'img') {
                const src = child.properties.src || '';
                if (!cleanImageUrl(src)) {
                    // Markdown 圖片的網址會先被編碼，還原後再看是不是嵌入碼
                    let decoded = '';
                    try { decoded = decodeURI(src); } catch { /* 編碼不合法，當成沒有網址 */ }
                    const url = cleanImageUrl(decoded);
                    if (!url) return false;
                    child.properties.src = url;
                }
            }
            visit(child);
            return true;
        });
    };
    return visit;
}
