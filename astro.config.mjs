// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import cloudflare from '@astrojs/cloudflare';

export default defineConfig({
  output: 'server',
  adapter: cloudflare(),
  // Astro 7 : la valeur par défaut est passée à 'jsx', qui supprime les espaces
  // entre éléments en ligne (« <strong>a</strong>\n<em>b</em> » → « ab »).
  // On garde le comportement d'Astro 6, le contenu étant écrit en dur dans les .astro.
  compressHTML: true,
  vite: {
    plugins: [tailwindcss()],
  },
});
