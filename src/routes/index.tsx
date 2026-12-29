import { createFileRoute } from '@tanstack/react-router'
import { TravelTimelineApp } from '../components/TravelTimelineApp'

export const Route = createFileRoute('/')({
  component: IndexRoute,
})

function IndexRoute() {
  return <TravelTimelineApp />
}
