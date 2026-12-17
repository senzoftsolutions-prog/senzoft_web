import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { absoluteUrl, buildBreadcrumbs, breadcrumbSchema, HOME_DESCRIPTION, HOME_TITLE, homePageSchemas } from './src/seo/seo'

import { staticPages } from './src/seo/staticPages'

function escapeHtml(text: string) {
	return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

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

					const homeShell = shell.source
					const pageShell = homeShell.replace(
						/<script type="application\/ld\+json" data-seo-jsonld="true">[^<]*<\/script>\s*/g,
						'',
					)
					const spaShell = pageShell.replace(/<(?:meta property="og:url" content|link rel="canonical" href)="[^"]+"\s*\/?>\s*/g, '')
					this.emitFile({
						type: 'asset',
						fileName: 'spa.html',
						source: spaShell,
					})

					for (const [path, metadata] of staticPages) {
						const title = escapeHtml(metadata.title)
						const description = escapeHtml(metadata.description)
						const breadcrumbs = buildBreadcrumbs(path)
						const schema = JSON.stringify(breadcrumbSchema(breadcrumbs)).replace(/</g, '\\u003c')
						const links = [...staticPages].filter(([url]) =>
							url !== path && (url.slice(0, url.lastIndexOf('/')) || '/') === path
						).map(([url, page]) => `<li><a href="${escapeHtml(url)}">${escapeHtml(page.title.split(' | ')[0])}</a></li>`).join('')
						const summary = `<noscript><main><h1>${title}</h1><p>${description}</p><nav><a href="/">SENZOFT</a><ul>${links}</ul></nav></main></noscript>`
						const source = (path === '/' ? homeShell : pageShell)
							.replaceAll(HOME_TITLE, () => title)
							.replaceAll(HOME_DESCRIPTION, () => description)
							.replace(/(<(?:meta property="og:url" content|link rel="canonical" href)=")[^"]+"/g,
								(_match, prefix: string) => `${prefix}${absoluteUrl(path)}"`)
							.replace('</head>', () => path === '/' ? '</head>' :
								`<script type="application/ld+json" data-seo-jsonld="true">${schema}</script></head>`)
							.replace('<div id="root"></div>', () => `<div id="root">${summary}</div>`)
						if (path === '/') shell.source = source
						else {
							const fileName = ['/about', '/contact'].includes(path) ? path.slice(1) + '.html' : path.slice(1) + '/index.html'
							this.emitFile({ type: 'asset', fileName, source })
						}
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
