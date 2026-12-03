import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { Writable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadEnv } from 'vite'
import {
  CRAWL_NAV_LINKS,
  getIndexableRoutes,
  siteAssetUrl,
  siteUrl,
} from './seo-config.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const distIndex = path.join(root, 'dist', 'index.html')
const HOME_FILE = 'home.html'
const MISSING_ASSET_FILE = 'missing-asset.txt'

if (!fs.existsSync(distIndex)) {
  console.warn('[seo] dist/index.html not found - skip prerender')
  process.exit(0)
}

/** Must match INITIAL_ROOM_RATES_ELEMENT_ID in src/lib/roomRatesDb.ts */
const ROOM_RATES_ELEMENT_ID = 'room-rates-data'
const ROOM_RATES_TIMEOUT_MS = 10_000

/** Published rates from room_rates (public read), so prerendered prices match the live site. */
const fetchRoomRates = async () => {
  const env = loadEnv('production', root, 'VITE_')
  const supabaseUrl = env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '')
  const anonKey = env.VITE_SUPABASE_ANON_KEY?.trim()
  if (!supabaseUrl || !anonKey) {
    console.warn('[seo] Supabase env not set - prerendering catalog room prices')
    return null
  }
  try {
    const response = await fetch(
      `${supabaseUrl}/rest/v1/room_rates?select=room_id,price,list_price,total_rooms`,
      {
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
        signal: AbortSignal.timeout(ROOM_RATES_TIMEOUT_MS),
      }
    )
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const rows = await response.json()
    const rates = Object.fromEntries(
      rows
        .filter((row) => typeof row.price === 'number')
        .map((row) => [
          row.room_id,
          {
            price: row.price,
            listPrice: row.list_price ?? 0,
            ...(typeof row.total_rooms === 'number' ? { totalRooms: row.total_rooms } : {}),
          },
        ])
    )
    return Object.keys(rates).length > 0 ? rates : null
  } catch (error) {
    console.warn(`[seo] could not load room_rates (${error.message}) - prerendering catalog room prices`)
    return null
  }
}

const injectRoomRates = (html, rates) => {
  if (!rates) return html
  const json = JSON.stringify(rates).replace(/</g, '\\u003c')
  const tag = `<script type="application/json" id="${ROOM_RATES_ELEMENT_ID}">${json}</script>`
  return html.replace('</body>', () => `    ${tag}\n  </body>`)
}

const roomRates = await fetchRoomRates()
const baseHtml = injectRoomRates(fs.readFileSync(distIndex, 'utf8'), roomRates)
const routes = getIndexableRoutes()

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

const setMetaContent = (html, attr, key, value) => {
  const escaped = escapeHtml(value)
  const attrFirst = new RegExp(`(<meta[^>]+${attr}="${key}"[^>]+content=")([^"]*)(")`, 'i')
  if (attrFirst.test(html)) return html.replace(attrFirst, `$1${escaped}$3`)

  const contentFirst = new RegExp(`(<meta[^>]+content=")([^"]*)("[^>]+${attr}="${key}"[^>]*>)`, 'i')
  if (contentFirst.test(html)) return html.replace(contentFirst, `$1${escaped}$3`)

  return html.replace('</head>', `    <meta ${attr}="${key}" content="${escaped}" />\n  </head>`)
}

const setLinkHref = (html, rel, value) => {
  const pattern = new RegExp(`(<link[^>]+rel="${rel}"[^>]+href=")([^"]*)(")`, 'i')
  if (pattern.test(html)) return html.replace(pattern, `$1${escapeHtml(value)}$3`)
  return html.replace('</head>', `    <link rel="${rel}" href="${escapeHtml(value)}" />\n  </head>`)
}

const stripStaticSchemas = (html) =>
  html.replace(
    /\s*<script type="application\/ld\+json"[^>]*data-static-seo="true"[^>]*>[\s\S]*?<\/script>/gi,
    ''
  )

const stripHeroPreload = (html) =>
  html.replace(
    /\s*<link\b(?=[^>]*rel=["']preload["'])(?=[^>]*cherekh-hero-poster)[^>]*>\s*/gi,
    '\n'
  )

const stripHeroSplash = (html) => {
  let out = html.replace(/\s*<!-- Instant LCP shell[\s\S]*?<\/style>\s*/i, '')
  out = out.replace(/\s*<div id="hero-splash"[\s\S]*?<\/div>\s*/i, '')
  return out
}

const crawlHeading = (route) =>
  route.crawlHeading ||
  route.title.split(' | ')[0].split(' - ')[0].trim()

const injectCrawlableBody = (html, route) => {
  const nav = CRAWL_NAV_LINKS.map(
    (link) =>
      `<a href="${escapeHtml(siteUrl(link.path))}" style="color:#1E4D2B">${escapeHtml(link.label)}</a>`
  ).join(' · ')

  const block = `    <noscript id="static-crawl-content">
      <main style="max-width:42rem;margin:2rem auto;padding:0 1.25rem;font-family:Georgia,serif;color:#1a1a1a;line-height:1.6">
        <h1 style="font-size:1.75rem;margin:0 0 1rem">${escapeHtml(crawlHeading(route))}</h1>
        <p style="margin:0 0 1.25rem">${escapeHtml(route.description)}</p>
        <p style="margin:0;font-size:0.95rem"><strong>Cherekh Center</strong> - Thanchi, Bandarban, Bangladesh</p>
        <nav aria-label="Site pages" style="margin-top:1.25rem;font-size:0.9rem">${nav}</nav>
      </main>
    </noscript>
`

  if (html.includes('id="static-crawl-content"')) {
    return html.replace(
      /<noscript id="static-crawl-content">[\s\S]*?<\/noscript>\s*/i,
      `${block}\n`
    )
  }
  return html.replace('<div id="root">', `${block}    <div id="root">`)
}

/** Must match SUPABASE_PROXY_PATH in src/lib/supabase.ts */
const supabaseProxyLines = () => {
  const env = loadEnv('production', root, 'VITE_')
  if (env.VITE_SUPABASE_PROXY === 'off') return []
  const supabaseUrl = env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '')
  if (!supabaseUrl) {
    if (process.env.NETLIFY === 'true') {
      throw new Error('[seo] VITE_SUPABASE_URL is required to write the /sb/* Supabase proxy rule')
    }
    console.warn('[seo] VITE_SUPABASE_URL not set - skipping /sb/* Supabase proxy rule')
    return []
  }
  return [
    '',
    '# Supabase via own domain (some mobile carriers block *.supabase.co)',
    `/sb/*  ${supabaseUrl}/:splat  200!`,
  ]
}

const writeNetlifyRedirects = (routeList) => {
  const lines = [
    '# Auto-generated by scripts/prerender-meta.mjs',
    '# Prerender as .html files so Netlify Pretty URLs does not 301 /faq → /faq/',
    '# (sitemap + canonical are slashless; a 301 there is "Page with redirect" in Search Console)',
    ...supabaseProxyLines(),
    '',
    '# Rendered homepage (forced: dist/index.html is the empty SPA shell)',
    `/  /${HOME_FILE}  200!`,
    '',
  ]

  for (const route of routeList) {
    if (route.path === '/') continue
    lines.push(`${route.path}/  ${route.path}  301`)
    lines.push(`${route.path}  ${route.path}.html  200`)
  }

  lines.push(
    '',
    '# Team access API - proxy to Netlify Function (must be before SPA fallback)',
    '/api/team-members  /.netlify/functions/team-members  200',
    '/api/guest-assistant  /.netlify/functions/guest-assistant  200',
    '',
    '# Client-only routes (admin, auth, thank-you pages)',
    '/admin/*  /index.html  200',
    '/login  /index.html  200',
    '/thank-you  /index.html  200',
    '/conference-thank-you  /index.html  200',
    '/conference-room/booking/  /conference-room/booking  301',
    '/conference-room/booking  /index.html  200',
    '/contact/thank-you/  /contact/thank-you  301',
    '/contact/thank-you  /index.html  200',
    '',
    '# Old hashed files from a previous deploy: a real 404, not the SPA shell with a 200',
    `/assets/*  /${MISSING_ASSET_FILE}  404`,
    '',
    '# SPA fallback for other client routes (e.g. 404 page)',
    '/*  /index.html  200'
  )
  fs.writeFileSync(path.join(root, 'dist', MISSING_ASSET_FILE), 'Not found\n', 'utf8')
  fs.writeFileSync(path.join(root, 'dist', '_redirects'), `${lines.join('\n')}\n`, 'utf8')
}

const injectRouteMeta = (html, route, buildRouteSchema) => {
  const canonical = siteUrl(route.path)
  const ogImage = siteAssetUrl(route.ogImage || '/images/CherekhLogoFinal.png')
  const robots = route.robots || 'index, follow'

  let out = stripHeroPreload(html)
  if (route.path !== '/') {
    out = stripHeroSplash(out)
  }
  out = out.replace(/<title>.*?<\/title>/i, `<title>${escapeHtml(route.title)}</title>`)
  out = setMetaContent(out, 'name', 'description', route.description)
  out = setMetaContent(out, 'name', 'robots', robots)
  out = setMetaContent(out, 'name', 'googlebot', robots)
  out = setMetaContent(out, 'name', 'bingbot', robots)
  out = setLinkHref(out, 'canonical', canonical)
  out = setMetaContent(out, 'property', 'og:title', route.title)
  out = setMetaContent(out, 'property', 'og:description', route.description)
  out = setMetaContent(out, 'property', 'og:url', canonical)
  out = setMetaContent(out, 'property', 'og:image', ogImage)
  out = setMetaContent(out, 'name', 'twitter:title', route.title)
  out = setMetaContent(out, 'name', 'twitter:description', route.description)
  out = setMetaContent(out, 'name', 'twitter:image', ogImage)

  if (buildRouteSchema) {
    out = stripStaticSchemas(out)
    const schemaJson = JSON.stringify(buildRouteSchema(route.path)).replace(/</g, '\\u003c')
    const schemaTag = `<script type="application/ld+json" id="prerender-route-schema" data-static-seo="true">${schemaJson}</script>`
    out = out.replace('</head>', () => `${schemaTag}\n  </head>`)
  }

  return injectCrawlableBody(out, route)
}

const ssrEntry = path.join(root, 'dist-ssr', 'entry-server.js')
const ROOT_PLACEHOLDER = '<div id="root"></div>'
const RENDER_TIMEOUT_MS = 15_000

const streamToString = (stream) =>
  new Promise((resolve, reject) => {
    const chunks = []
    const sink = new Writable({
      write(chunk, _encoding, done) {
        chunks.push(Buffer.from(chunk))
        done()
      },
    })
    sink.on('finish', () => resolve(Buffer.concat(chunks).toString('utf8')))
    sink.on('error', reject)
    stream.pipe(sink)
  })

const loadSsrModule = async () => {
  if (!fs.existsSync(ssrEntry)) {
    console.warn(
      '[seo] dist-ssr/entry-server.js not found - pages keep meta tags and the static index.html schema only'
    )
    return { renderPage: null, buildRouteSchema: null }
  }
  const { render, buildRouteSchema, setInitialRoomRates } = await import(pathToFileURL(ssrEntry).href)
  setInitialRoomRates(roomRates)
  const renderPage = async (routePath) => {
    let timer
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`[seo] page render timed out for ${routePath}`)),
        RENDER_TIMEOUT_MS
      )
    })
    try {
      return await Promise.race([render(routePath).then(streamToString), timeout])
    } finally {
      clearTimeout(timer)
    }
  }
  return { renderPage, buildRouteSchema }
}

const injectRenderedBody = (html, route, body) => {
  if (!html.includes(ROOT_PLACEHOLDER)) {
    throw new Error(`[seo] ${ROOT_PLACEHOLDER} missing from dist/index.html`)
  }
  const withoutCrawlFallback = html.replace(
    /\s*<noscript id="static-crawl-content">[\s\S]*?<\/noscript>/i,
    ''
  )
  return withoutCrawlFallback.replace(
    ROOT_PLACEHOLDER,
    () => `<div id="root" data-prerendered="${escapeHtml(route.path)}">${body}</div>`
  )
}

/** The homepage lives in home.html; index.html stays an empty shell for client-only routes and the service worker fallback. */
const routeFilePath = (routePath) => {
  if (routePath === '/') return path.join(root, 'dist', HOME_FILE)
  const segments = routePath.split('/').filter(Boolean)
  return `${path.join(root, 'dist', ...segments)}.html`
}

const { renderPage, buildRouteSchema } = await loadSsrModule()

let rendered = 0
for (const route of routes) {
  const metaHtml = injectRouteMeta(baseHtml, route, buildRouteSchema)
  if (route.path === '/') fs.writeFileSync(distIndex, metaHtml, 'utf8')

  let html = metaHtml
  if (renderPage) {
    html = injectRenderedBody(metaHtml, route, await renderPage(route.path))
    rendered += 1
  }

  const filePath = routeFilePath(route.path)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, html, 'utf8')
}

writeNetlifyRedirects(routes)

console.log(`[seo] prerendered meta for ${routes.length} routes, full page HTML for ${rendered}`)
console.log(
  roomRates
    ? `[seo] prerendered live room_rates for ${Object.keys(roomRates).length} rooms`
    : '[seo] prerendered catalog room prices (room_rates unavailable)'
)
console.log(`[seo] wrote dist/_redirects with ${routes.length} prerendered paths`)
process.exit(0)
