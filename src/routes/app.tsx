import { createFileRoute } from '@tanstack/react-router'
import { TravelTimelineApp } from '../components/TravelTimelineApp'

export const Route = createFileRoute('/app')({
  head: () => ({
    meta: [{ title: 'Studio — My Travel Timeline' }],
  }),
  component: AppRoute,
})

function AppRoute() {
  return <TravelTimelineApp />
}
