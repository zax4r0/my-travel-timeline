import type { TravelLeg } from './types'

const DB_NAME = 'travelTimelineDB_v1'
const STORE_NAME = 'datasets'
const DATASET_KEY = 'processed_legs_v1'
const LS_FALLBACK_KEY = 'travelTimeline_processedLegs_v1'

export interface StoredDataset {
  legs: TravelLeg[]
  defaultAutoHidePatterns: Record<string, boolean>
  uploadStatus: string | null
  savedAt: number
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'))
  })
}

/**
 * Persist the full processed Timeline.json dataset (including resolved place names
 * and OSRM road geometries) in IndexedDB so reloads are instant with zero re-fetching.
 * Falls back gracefully to localStorage for smaller datasets if IndexedDB is blocked.
 */
export async function saveProcessedDataset(payload: StoredDataset): Promise<void> {
  if (typeof window === 'undefined' || !Array.isArray(payload?.legs)) return
  try {
    const db = await openDB()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put(payload, DATASET_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
    return
  } catch {
    // Fallback to localStorage for modest datasets
    try {
      const serialized = JSON.stringify(payload)
      if (serialized.length < 3_500_000) {
        window.localStorage.setItem(LS_FALLBACK_KEY, serialized)
      }
    } catch {
      // Ignore quota errors
    }
  }
}

export async function loadProcessedDataset(): Promise<StoredDataset | null> {
  if (typeof window === 'undefined') return null
  try {
    const db = await openDB()
    const result = await new Promise<StoredDataset | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).get(DATASET_KEY)
      req.onsuccess = () => resolve((req.result as StoredDataset) || null)
      req.onerror = () => reject(req.error)
    })
    db.close()
    if (result && Array.isArray(result.legs)) return result
  } catch {
    // Try localStorage fallback
  }

  try {
    const raw = window.localStorage.getItem(LS_FALLBACK_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as StoredDataset
    return parsed && Array.isArray(parsed.legs) ? parsed : null
  } catch {
    return null
  }
}

export async function clearProcessedDataset(): Promise<void> {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(LS_FALLBACK_KEY)
  } catch {
    // Ignore
  }
  try {
    const db = await openDB()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(DATASET_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    // Ignore
  }
}
