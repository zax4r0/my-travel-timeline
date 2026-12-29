import { createFileRoute } from '@tanstack/react-router'
import { ExploreMapPage } from '../components/ExploreMapPage'
import { LEGAL_OPERATOR } from '../lib/legalConfig'

export const Route = createFileRoute('/explore')({
  head: () => ({
    meta: [
      { title: `Explore Map — ${LEGAL_OPERATOR.brandName}` },
      {
        name: 'description',
        content:
          'Pan and zoom interactively across your processed travel timeline routes and hidden legs.',
      },
    ],
  }),
  component: ExploreMapPage,
})
