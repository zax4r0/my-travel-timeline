import { createFileRoute } from '@tanstack/react-router'
import { TravelTimelineApp } from '../components/TravelTimelineApp'
import { buildSeoHead } from '../lib/seo'

export const Route = createFileRoute('/app')({
  head: () =>
    buildSeoHead({
      title: 'Studio — My Travel Timeline',
      description:
        'Drop your Google Timeline JSON to filter commutes, customize map themes, preview 3D routes, and export crisp 1080p, 2K, or 4K MP4 travel reels locally in your browser.',
      keywords:
        'travel reel studio, google timeline studio, mp4 travel map export, 9:16 travel reel',
      path: '/app',
    }),
  component: AppRoute,
})

function AppRoute() {
  return <TravelTimelineApp />
}
