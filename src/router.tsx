import { createRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'

/**
 * Factory creating a fresh router instance per SSR request
 * to prevent cross-request state leaks in TanStack Start.
 */
export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
  })
}
