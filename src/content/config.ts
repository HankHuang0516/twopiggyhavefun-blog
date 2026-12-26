import { defineCollection, z } from 'astro:content';
import { cleanImageUrl } from '../utils/images.mjs';
import { visibleTags } from '../utils/posts.mjs';

const posts = defineCollection({
    schema: z.object({
        title: z.string(),
        date: z.string().or(z.date()),
        cover: z.string().optional().transform(cleanImageUrl), // 不是網址就當成沒有封面
        tags: z.array(z.string()).optional().transform(visibleTags), // 全站都從這裡拿標籤
        category: z.string().optional(), // 個人分類 from Pixnet
        originalUrl: z.string().optional(),
        businessHours: z.string().nullable().optional(),
        isPermanentlyClosed: z.boolean().nullable().optional(),
        lat: z.number().optional(),
        lng: z.number().optional(),
        address: z.string().optional(),
        pinned: z.boolean().optional(),
    }),
});

export const collections = { posts };
