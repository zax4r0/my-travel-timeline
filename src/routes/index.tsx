import { createFileRoute } from '@tanstack/react-router'
import { HomePage } from '../components/HomePage'
import { buildSeoHead, HOME_JSON_LD } from '../lib/seo'

export const Route = createFileRoute('/')({
  head: () =>
    buildSeoHead({
      title: 'My Travel Timeline — Animate Your Google Timeline in Your Browser',
      description:
        'Turn your Google Timeline JSON into cinematic 9:16, 4:5, and 1:1 MP4 travel reels right in your browser. Zero uploads, free, with export guides for Android, iPhone, and Desktop.',
      keywords:
        'google timeline visualizer, timeline.json to video, travel map animation, google maps timeline reel, location history video, travel map maker, local-first travel timeline',
      path: '/',
      jsonLd: HOME_JSON_LD,
    }),
  component: IndexRoute,
})

function IndexRoute() {
  return <HomePage />
}
