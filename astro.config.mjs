import { defineConfig } from 'astro/config';
import tailwind from '@astrojs/tailwind';

import sitemap from '@astrojs/sitemap';

import { rehypeCleanImages } from './src/utils/images.mjs';
import { duplicatePostRedirects, internalTagRedirects } from './src/utils/posts.mjs';

export default defineConfig({
    integrations: [tailwind(), sitemap()],
    markdown: { rehypePlugins: [rehypeCleanImages] },
    redirects: { ...internalTagRedirects, ...duplicatePostRedirects },
    // Explicitly set base to / for root domain hosting
    base: '/',
    // Replace with your GitHub username and repository name
    // Example: https://my-username.github.io/my-repo/
    site: 'https://twopiggyhavefun.uk',
});