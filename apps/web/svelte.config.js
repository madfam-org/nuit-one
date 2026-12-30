import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    adapter: adapter(),
    serviceWorker: {
      // hooks.client.ts registers a build-specific script after the page loads.
      register: false,
      // Instrument programs are verified and stored on selection in practice.
      files: (path) => !/\.DS_Store|^\/?instruments\/programs\//.test(path),
    },
    alias: {
      $lib: './src/lib',
      '$lib/*': './src/lib/*',
    },
  },
};

export default config;
