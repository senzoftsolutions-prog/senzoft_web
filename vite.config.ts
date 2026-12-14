import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { absoluteUrl, BRAND_PAGE_METADATA, HOME_DESCRIPTION, HOME_TITLE, homePageSchemas } from './src/seo/seo'

export default defineConfig({
	plugins: [
        {
            name: 'senzoft-offer-entry',
            configureServer(server) {
                server.middlewares.use((request, _response, next) => {
                    if (/^\/offer-app(?:\/|\?|$)/.test(request.url ?? '')) request.url = '/offer-app.html'
                    next()
                })
            },
            configurePreviewServer(server) {
                server.middlewares.use((request, _response, next) => {
                    if (/^\/offer-app(?:\/|\?|$)/.test(request.url ?? '')) request.url = '/offer-app.html'
                    next()
                })
            },
        },
		react(),
		tailwindcss(),
		{
			name: 'senzoft-home-metadata',
			transformIndexHtml(html, context) {
				if (context.path === '/offer-app.html') return html
				return {
					html: html.replaceAll('__SENZOFT_HOME_TITLE__', HOME_TITLE)
						.replaceAll('__SENZOFT_HOME_DESCRIPTION__', HOME_DESCRIPTION),
					tags: homePageSchemas().map((schema) => ({
						tag: 'script',
						attrs: { type: 'application/ld+json', 'data-seo-jsonld': 'true' },
						children: JSON.stringify(schema).replace(/</g, '\\u003c'),
						injectTo: 'head' as const,
					})),
				}
			},
			generateBundle: {
				order: 'post',
				handler(_options, bundle) {
					const shell = bundle['index.html']
					if (shell?.type !== 'asset' || typeof shell.source !== 'string') return

					const pageShell = shell.source.replace(
						/<script type="application\/ld\+json" data-seo-jsonld="true">[^<]*<\/script>\s*/g,
						'',
					)
					const spaShell = pageShell.replace(/<(?:meta property="og:url" content|link rel="canonical" href)="[^"]+"\s*\/?>\s*/g, '')
					this.emitFile({
						type: 'asset',
						fileName: 'spa.html',
						source: spaShell,
					})

					for (const [path, metadata] of Object.entries(BRAND_PAGE_METADATA)) {
						const source = pageShell
							.replaceAll(`content="${HOME_TITLE}"`, `content="${metadata.title}"`)
							.replace(`<title>${HOME_TITLE}</title>`, `<title>${metadata.title}</title>`)
							.replaceAll(`content="${HOME_DESCRIPTION}"`, `content="${metadata.description}"`)
							.replace(/(<(?:meta property="og:url" content|link rel="canonical" href)=")[^"]+"/g,
								(_match, prefix: string) => `${prefix}${absoluteUrl(path)}"`)
						this.emitFile({ type: 'asset', fileName: `${path}.html`, source })
					}
				},
			},
		},
	],
	build: {
		rollupOptions: {
			input: { main: resolve('index.html'), offers: resolve('offer-app.html') },
			output: {
				manualChunks(id) {
					if (!id.includes('node_modules')) return

					if (
						id.includes('/react/') ||
						id.includes('/react-dom/') ||
						id.includes('/scheduler/')
					) {
						return 'react-vendor'
					}

					if (id.includes('/react-router') || id.includes('/@remix-run/')) {
						return 'router-vendor'
					}

					if (
						id.includes('/framer-motion/') ||
						id.includes('/motion-dom/') ||
						id.includes('/motion-utils/')
					) {
						return 'motion-vendor'
					}
				},
			},
		},
	},
	server: {
		watch: {
			usePolling: true,
			interval: 1000,
		},
	},
})
