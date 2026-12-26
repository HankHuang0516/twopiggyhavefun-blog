/** 匯入時留下的標籤和誤抓的連結文字，不給讀者看，也不產生分類頁（一律小寫） */
export const INTERNAL_TAGS = ['pixnet', 'unread', 'pixnet-sync', 'auto-imported', '請點這', 'fb粉絲團', '網路購物網'];

export const visibleTags = tags => tags?.filter(tag => !INTERNAL_TAGS.includes(tag.trim().toLowerCase()));

/** 舊的內部標籤分類頁（含分頁）轉到首頁；頁數是移除前實際有的 */
const OLD_TAG_PAGES = { pixnet: 64, unread: 59, 請點這: 1, fb粉絲團: 1, 網路購物網: 1 };
export const internalTagRedirects = Object.fromEntries(
    Object.entries(OLD_TAG_PAGES).flatMap(([tag, pages]) =>
        Array.from({ length: pages }, (_, i) => [`/category/${tag}${i ? `/${i + 1}` : ''}`, '/'])));

/** 同一篇匯入兩次：舊編號 → 新編號 */
export const DUPLICATE_POSTS = Object.fromEntries(
    ['225049611', '225077269', '225105183', '226941862', '227144089'].map(id => [id, `12${id}`]));

export const duplicatePostRedirects = Object.fromEntries(
    Object.entries(DUPLICATE_POSTS).map(([old, current]) => [`/posts/${old}`, `/posts/${current}`]));

const CHARS_PER_MINUTE = 400;

/** 讀者真的會讀到的字數：中日文一字算一字，英文和數字一個詞算一字 */
export function readingStats(body = '') {
    const text = body
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<\/?[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi, ' ')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
        .replace(/\]\([^)]*\)/g, ' ')
        .replace(/(?:https?:\/\/|www\.)[^\s<>()"'\u3000-\u9fff\uff00-\uffef]+/gi, ' ')
        .replace(/&(?:[a-z]+|#\d+|#x[\da-f]+);/gi, ' ');
    const words = (text.match(/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]|[A-Za-z0-9\u00c0-\u024f]+(?:['’.\-][A-Za-z0-9]+)*/g) || []).length;
    return { words, minutes: Math.max(1, Math.ceil(words / CHARS_PER_MINUTE)) };
}
