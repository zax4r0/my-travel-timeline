import { LEGAL_OPERATOR } from './legalConfig'

export const SITE_ORIGIN = LEGAL_OPERATOR.siteUrl
export const OG_IMAGE_URL = `${SITE_ORIGIN}/og-image.png`
export const OG_SQUARE_URL = `${SITE_ORIGIN}/og-square.png`
export const OG_IMAGE_ALT =
  'My Travel Timeline — animate your Google Timeline JSON into cinematic 9:16, 4:5, and 1:1 MP4 travel reels right in your browser.'

export interface SeoConfig {
  title: string
  description: string
  path: string
  keywords?: string
  ogType?: 'website' | 'article'
  robots?: string
  jsonLd?: Record<string, unknown> | Array<Record<string, unknown>>
}

type HeadMeta = Record<string, string>
type HeadLink = Record<string, string>
type HeadScript = { type: string; children: string }

/**
 * Generates complete SEO, Open Graph (Facebook, Instagram, Telegram, WhatsApp,
 * LinkedIn, Discord, Slack, iMessage), Twitter/X Card, canonical URL, and
 * optional JSON-LD structured data for TanStack Router route `head()`.
 */
export function buildSeoHead(config: SeoConfig): {
  meta: HeadMeta[]
  links: HeadLink[]
  scripts: HeadScript[]
} {
  const normalizedPath = config.path.startsWith('/') ? config.path : `/${config.path}`
  const canonicalUrl =
    normalizedPath === '/' ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}${normalizedPath}`
  const robots =
    config.robots ?? 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1'

  const meta: HeadMeta[] = [
    { title: config.title },
    { name: 'description', content: config.description },
    { name: 'robots', content: robots },
    { name: 'googlebot', content: robots },
    { name: 'author', content: LEGAL_OPERATOR.legalEntity },
    { name: 'application-name', content: LEGAL_OPERATOR.brandName },
    ...(config.keywords ? [{ name: 'keywords', content: config.keywords }] : []),

    // Open Graph (Telegram, WhatsApp, Facebook, Instagram, LinkedIn, Discord, Slack, iMessage)
    { property: 'og:type', content: config.ogType ?? 'website' },
    { property: 'og:site_name', content: LEGAL_OPERATOR.brandName },
    { property: 'og:locale', content: 'en_US' },
    { property: 'og:url', content: canonicalUrl },
    { property: 'og:title', content: config.title },
    { property: 'og:description', content: config.description },
    { property: 'og:image', content: OG_IMAGE_URL },
    { property: 'og:image:secure_url', content: OG_IMAGE_URL },
    { property: 'og:image:type', content: 'image/png' },
    { property: 'og:image:width', content: '1200' },
    { property: 'og:image:height', content: '630' },
    { property: 'og:image:alt', content: OG_IMAGE_ALT },

    // Twitter / X Card
    { name: 'twitter:card', content: 'summary_large_image' },
    { name: 'twitter:url', content: canonicalUrl },
    { name: 'twitter:title', content: config.title },
    { name: 'twitter:description', content: config.description },
    { name: 'twitter:image', content: OG_IMAGE_URL },
    { name: 'twitter:image:alt', content: OG_IMAGE_ALT },
    { name: 'twitter:domain', content: new URL(SITE_ORIGIN).host },

    // Pinterest / Legacy / Mobile Web App hints
    { name: 'mobile-web-app-capable', content: 'yes' },
    { name: 'apple-mobile-web-app-capable', content: 'yes' },
    { name: 'apple-mobile-web-app-title', content: 'Timeline' },
    { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' },
    { name: 'format-detection', content: 'telephone=no' },
    { name: 'msapplication-TileColor', content: '#09090b' },
  ]

  const links: HeadLink[] = [{ rel: 'canonical', href: canonicalUrl }]

  const scripts: HeadScript[] = []
  if (config.jsonLd) {
    const entries = Array.isArray(config.jsonLd) ? config.jsonLd : [config.jsonLd]
    for (const entry of entries) {
      scripts.push({
        type: 'application/ld+json',
        children: JSON.stringify(entry),
      })
    }
  }

  return { meta, links, scripts }
}

/** Rich structured data for the landing page (Google Search rich results). */
export const HOME_JSON_LD: Array<Record<string, unknown>> = [
  {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: LEGAL_OPERATOR.brandName,
    url: `${SITE_ORIGIN}/`,
    description:
      'Local-first browser studio that turns Google Timeline JSON into animated 9:16, 4:5, and 1:1 MP4 travel reels.',
  },
  {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: LEGAL_OPERATOR.brandName,
    url: `${SITE_ORIGIN}/app`,
    applicationCategory: 'TravelApplication',
    operatingSystem: 'Any (Modern Web Browser)',
    browserRequirements: 'Requires JavaScript, HTML5 Canvas, IndexedDB',
    image: [OG_IMAGE_URL, OG_SQUARE_URL],
    screenshot: OG_IMAGE_URL,
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    featureList: [
      '100% local-first Google Timeline.json parsing in browser memory',
      'Animated 9:16, 4:5, 1:1, and fullscreen travel maps',
      'Export 1080p, 2K, and 4K MP4 travel reels directly in-browser',
      'Step-by-step export guides for Android, iPhone, and Desktop',
      'Zero accounts, zero backend uploads, zero tracking cookies',
    ],
    author: {
      '@type': 'Person',
      name: LEGAL_OPERATOR.legalEntity,
      url: LEGAL_OPERATOR.repoUrl,
    },
  },
  {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: 'How to animate your Google Timeline JSON into a travel reel',
    description:
      'Export your Google Maps Timeline.json file on Android, iPhone, or Desktop and turn it into an animated travel map video in your browser.',
    step: [
      {
        '@type': 'HowToStep',
        position: 1,
        name: 'Export Timeline.json',
        text: 'Export your Timeline JSON from Android Settings (Location → Timeline), iPhone Google Maps app (Your Timeline → Location & privacy), or Google Takeout.',
      },
      {
        '@type': 'HowToStep',
        position: 2,
        name: 'Import locally in the Studio',
        text: 'Open /app and drop Timeline.json onto the map stage. Parsing, despiking, and route filtering run in your browser memory with zero server uploads.',
      },
      {
        '@type': 'HowToStep',
        position: 3,
        name: 'Customize & export MP4 reel',
        text: 'Choose a map theme, aspect ratio (9:16, 4:5, or 1:1), pacing, and record a sharp MP4 video straight from your browser.',
      },
    ],
  },
]
