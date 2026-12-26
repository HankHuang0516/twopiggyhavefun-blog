import { defineConfig } from 'astro/config';
import tailwind from '@astrojs/tailwind';

import sitemap from '@astrojs/sitemap';

import { rehypeCleanImages } from './src/utils/images.mjs';

export default defineConfig({
    integrations: [tailwind(), sitemap()],
    markdown: { rehypePlugins: [rehypeCleanImages] },
    // Explicitly set base to / for root domain hosting
    base: '/',
    // Replace with your GitHub username and repository name
    // Example: https://my-username.github.io/my-repo/
    site: 'https://twopiggyhavefun.uk',
});