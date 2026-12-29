import { createFileRoute } from '@tanstack/react-router'
import { ExploreMapPage } from '../components/ExploreMapPage'

export const Route = createFileRoute('/explore')({
  component: ExploreMapPage,
})
