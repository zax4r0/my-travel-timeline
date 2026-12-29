import { createFileRoute } from '@tanstack/react-router'
import { ExploreMapPage } from '../components/ExploreMapPage'
import { LEGAL_OPERATOR } from '../lib/legalConfig'
import { buildSeoHead } from '../lib/seo'

export const Route = createFileRoute('/explore')({
  head: () =>
    buildSeoHead({
      title: `Explore Map — ${LEGAL_OPERATOR.brandName}`,
      description:
        'Pan and zoom interactively across your processed travel timeline routes and hidden legs.',
      path: '/explore',
      robots: 'noindex, follow',
    }),
  component: ExploreMapPage,
})
