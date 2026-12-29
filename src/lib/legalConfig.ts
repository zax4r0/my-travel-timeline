/**
 * Central legal, compliance, and third-party disclosure configuration.
 *
 * IMPORTANT: Replace the bracketed placeholder values in `LEGAL_OPERATOR` with
 * your real legal entity name, contact email, mailing address, and governing
 * jurisdiction before publishing publicly or operating commercially.
 *
 * Everything in `THIRD_PARTY_SERVICES` and `BROWSER_STORAGE_ITEMS` mirrors the
 * actual network requests and storage keys implemented in `src/lib/*`.
 */

export const LEGAL_OPERATOR = {
  brandName: 'My Travel Timeline',
  shortMark: 'MY TIMELINE',
  legalEntity: '[Your Name or Legal Entity Name]',
  contactEmail: '[privacy@yourdomain.com]',
  postalAddress: '[Your Street Address, City, State/Region, Postal Code, Country]',
  governingLaw: '[Your Country / State Jurisdiction]',
  venue: '[Your City / Courts of Competent Jurisdiction]',
  liabilityCap: 'USD $0 (for free use) or the amount you paid us in the 12 months preceding the claim, whichever is greater',
  effectiveDate: 'December 29, 2026',
  lastUpdated: 'December 29, 2026',
} as const

export interface ThirdPartyService {
  name: string
  category: string
  hosts: string[]
  dataSent: string
  precision: string
  trigger: 'Automatic on map load' | 'Automatic on import' | 'Automatic on ground legs' | 'Toggle-gated (Weather ON)' | 'Toggle-gated (Tourism ON)' | 'Automatic for non-flying legs < 35 km'
  purpose: string
  policyUrl: string
  attribution: string
}

export const THIRD_PARTY_SERVICES: ThirdPartyService[] = [
  {
    name: 'Esri ArcGIS Online Map Tiles',
    category: 'Base Maps & Labels',
    hosts: ['server.arcgisonline.com', 'services.arcgisonline.com'],
    dataSent: 'Tile coordinates (z/x/y), IP address, standard HTTP headers (User-Agent, Referer).',
    precision: 'Viewport region & zoom level',
    trigger: 'Automatic on map load',
    purpose: 'Renders satellite, streets, NatGeo, topo, ocean, light/dark canvas, and reference label map tiles.',
    policyUrl: 'https://www.esri.com/en-us/privacy/overview',
    attribution: 'Tiles © Esri & contributors',
  },
  {
    name: 'AWS Open Data Terrain Tiles',
    category: '3D Elevation (DEM)',
    hosts: ['s3.amazonaws.com/elevation-tiles-prod/terrarium'],
    dataSent: 'Tile coordinates (z/x/y), IP address, standard HTTP headers.',
    precision: 'Viewport region & zoom level',
    trigger: 'Automatic on map load',
    purpose: 'Supplies Terrarium elevation tiles for 3D terrain rendering and preloading.',
    policyUrl: 'https://aws.amazon.com/privacy/',
    attribution: 'Terrain tiles © Mapzen / Tilezen / AWS Open Data',
  },
  {
    name: 'OpenFreeMap',
    category: '3D Vector Tiles',
    hosts: ['tiles.openfreemap.org'],
    dataSent: 'Vector tile requests, IP address, standard HTTP headers.',
    precision: 'Viewport region & zoom level',
    trigger: 'Automatic on map load',
    purpose: 'Provides OpenStreetMap-derived vector map data when 3D mode is active.',
    policyUrl: 'https://openfreemap.org/privacy/',
    attribution: '© OpenFreeMap · © OpenStreetMap contributors',
  },
  {
    name: 'BigDataCloud Reverse Geocoding',
    category: 'Place Name Lookup',
    hosts: ['api.bigdatacloud.net'],
    dataSent: 'Start/end latitude & longitude rounded to 4 decimals, requested language (`en`), IP address.',
    precision: '~11 m (4 decimal places)',
    trigger: 'Automatic on import',
    purpose: 'Converts missing or coordinate-only trip endpoints into human-readable city and locality names (cached locally).',
    policyUrl: 'https://www.bigdatacloud.com/privacy-and-cookies-policy',
    attribution: 'Reverse geocoding by BigDataCloud',
  },
  {
    name: 'OpenStreetMap Nominatim (Fallback)',
    category: 'Place Name Lookup',
    hosts: ['nominatim.openstreetmap.org'],
    dataSent: 'Start/end latitude & longitude rounded to 4 decimals, IP address, standard HTTP headers.',
    precision: '~11 m (4 decimal places)',
    trigger: 'Automatic on import',
    purpose: 'Fallback reverse geocoder used when BigDataCloud does not return a city/locality name (cached locally).',
    policyUrl: 'https://osmfoundation.org/wiki/Privacy_Policy',
    attribution: '© OpenStreetMap contributors (ODbL)',
  },
  {
    name: 'Project OSRM (Public Routing Server)',
    category: 'Road Geometry',
    hosts: ['router.project-osrm.org'],
    dataSent: 'Ground trip waypoint latitude/longitude rounded to 5 decimals, IP address, standard HTTP headers.',
    precision: '~1.1 m (5 decimal places)',
    trigger: 'Automatic on ground legs',
    purpose: 'Traces highway and driving road geometry for sparse ground legs and land gaps (cached locally).',
    policyUrl: 'https://github.com/Project-OSRM/osrm-backend',
    attribution: 'Routing by OSRM · Data © OpenStreetMap contributors',
  },
  {
    name: 'Open-Meteo Weather API',
    category: 'Historical Weather',
    hosts: ['archive-api.open-meteo.com', 'api.open-meteo.com'],
    dataSent: 'Rounded latitude/longitude (`0.25°` grid), trip date, and approximate hour; IP address.',
    precision: '~28 km (0.25° grid)',
    trigger: 'Toggle-gated (Weather ON)',
    purpose: 'Enriches trips with historical or forecast weather icons, temperature, cloud cover, and precipitation.',
    policyUrl: 'https://open-meteo.com/en/terms',
    attribution: 'Weather data by Open-Meteo.com (CC BY 4.0)',
  },
  {
    name: 'Wikimedia / English Wikipedia GeoSearch',
    category: 'Tourist Landmarks',
    hosts: ['en.wikipedia.org/w/api.php'],
    dataSent: 'Destination latitude/longitude rounded to 5 decimals (`gsradius=900`), IP address.',
    precision: '~1.1 m (5 decimal places)',
    trigger: 'Toggle-gated (Tourism ON)',
    purpose: 'Identifies nearby landmark or point-of-interest titles for ground legs when Tourism highlights are enabled.',
    policyUrl: 'https://foundation.wikimedia.org/wiki/Policy:Privacy_policy',
    attribution: 'Landmark titles © Wikipedia / Wikimedia contributors (CC BY-SA 4.0)',
  },
  {
    name: 'Overpass API Mirrors (OpenStreetMap)',
    category: '3D Building Footprints',
    hosts: ['overpass.kumi.systems', 'overpass.private.coffee', 'overpass-api.de'],
    dataSent: 'Latitude/longitude rounded to 5 decimals for nearby building footprint queries, IP address.',
    precision: '~1.1 m (5 decimal places)',
    trigger: 'Automatic for non-flying legs < 35 km',
    purpose: 'Fetches building footprint polygons for zoomed-in monument and city rendering (cached locally). Note: may include routine non-monument stops such as home or work.',
    policyUrl: 'https://osmfoundation.org/wiki/Privacy_Policy',
    attribution: 'Building data © OpenStreetMap contributors (ODbL)',
  },
]

export interface StorageItem {
  mechanism: 'IndexedDB' | 'localStorage'
  name: string
  category: 'Strictly Necessary' | 'Functional' | 'Performance Cache'
  contents: string
  retention: string
}

export const BROWSER_STORAGE_ITEMS: StorageItem[] = [
  {
    mechanism: 'IndexedDB',
    name: 'travelTimelineDB_v1 / datasets / processed_legs_v1',
    category: 'Functional',
    contents: 'Your imported and processed travel legs, coordinates, derived distances, road shapes, weather, and landmark metadata.',
    retention: 'Until you click "Clear Data & Preferences" or clear site storage in your browser.',
  },
  {
    mechanism: 'localStorage',
    name: 'travelTimeline_processedLegs_v1',
    category: 'Functional',
    contents: 'Fallback copy of processed dataset used only if IndexedDB is blocked or unavailable and the dataset fits size limits.',
    retention: 'Until you clear app data or browser storage.',
  },
  {
    mechanism: 'localStorage',
    name: 'travelTimeline_prefs_v3',
    category: 'Strictly Necessary',
    contents: 'Studio preferences (timeline title, map theme, aspect ratio, HUD font, filter thresholds, manual trip overrides, toggles).',
    retention: 'Until you clear app data or browser storage.',
  },
  {
    mechanism: 'localStorage',
    name: 'travelTimeline_geoCache_v1',
    category: 'Performance Cache',
    contents: 'Cached reverse-geocoded city and locality names keyed by ~2.5 km coordinate buckets (capped at 1,200 saved entries).',
    retention: 'Until cleared via browser storage or app reset.',
  },
  {
    mechanism: 'localStorage',
    name: 'travelTimeline_roadCache_v2',
    category: 'Performance Cache',
    contents: 'Cached OSRM road polylines and `noroute` markers keyed by rounded start/end buckets (capped at 180 saved entries).',
    retention: 'Until cleared via browser storage or app reset.',
  },
  {
    mechanism: 'localStorage',
    name: 'travelTimeline_buildings_v1',
    category: 'Performance Cache',
    contents: 'Cached OpenStreetMap building footprint polygons for zoomed-in rendering (capped at 36 saved clusters).',
    retention: 'Until cleared via browser storage or app reset.',
  },
  {
    mechanism: 'localStorage',
    name: 'travelTimeline_heroDemoPos_v1',
    category: 'Functional',
    contents: 'Last playback position, cumulative demo distance, camera view, and selected tile layer for the illustrative home-page demo map (contains no user data).',
    retention: 'Until cleared via browser storage.',
  },
]

export const LEGAL_LINKS = [
  { to: '/privacy', label: 'Privacy Policy' },
  { to: '/terms', label: 'Terms & Conditions' },
  { to: '/cookies', label: 'Cookies & Storage' },
  { to: '/disclosures', label: 'Data Disclosures' },
] as const
