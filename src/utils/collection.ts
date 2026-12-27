import { getCollection } from 'astro:content';
import { DUPLICATE_POSTS } from './posts.mjs';

/** 全站都從這裡拿文章；重複匯入的舊編號不列出（檔案留著，網址轉到新的那篇） */
export async function getPosts() {
    return (await getCollection('posts')).filter(p => p.data && !(p.slug in DUPLICATE_POSTS));
}
