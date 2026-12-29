import { createFileRoute } from '@tanstack/react-router'
import { HomePage } from '../components/HomePage'

export const Route = createFileRoute('/')({
  head: () => ({
    meta: [
      { title: 'My Travel Timeline — Animate Your Google Timeline in Your Browser' },
      {
        name: 'description',
        content:
          'Turn your Google Timeline JSON into a cinematic travel reel in your browser. Step-by-step export guides for Android, iPhone, and Desktop.',
      },
    ],
  }),
  component: IndexRoute,
})

function IndexRoute() {
  return <HomePage />
}
