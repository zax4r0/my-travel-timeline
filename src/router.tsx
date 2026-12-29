import { createRouter, Link, type ErrorComponentProps } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'

function DefaultErrorComponent({ error, reset }: ErrorComponentProps) {
  const message =
    error instanceof Error && error.message
      ? error.message
      : 'An unexpected error occurred while rendering this page.'

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-zinc-950 p-6 text-center text-zinc-100">
      <div className="max-w-md rounded-2xl border border-zinc-800 bg-zinc-900/70 p-6 shadow-xl">
        <h1 className="text-xl font-semibold text-zinc-50">Something went wrong</h1>
        <p className="mt-2 text-sm text-zinc-400">{message}</p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              reset()
              if (typeof window !== 'undefined') window.location.reload()
            }}
            className="cursor-pointer rounded-md bg-zinc-100 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white"
          >
            Reload page
          </button>
          <Link
            to="/"
            className="rounded-md border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-zinc-800"
          >
            Go Home
          </Link>
        </div>
      </div>
    </main>
  )
}

/**
 * Factory creating a fresh router instance per SSR request
 * to prevent cross-request state leaks in TanStack Start.
 */
export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultErrorComponent: DefaultErrorComponent,
  })
}
