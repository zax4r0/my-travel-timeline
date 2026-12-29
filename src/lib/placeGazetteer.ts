import { haversineKm } from './geometry'
import type { LatLngTuple } from './types'

export interface GazetteerEntry {
  name: string
  city: string
  lat: number
  lng: number
  radiusKm: number
  isAirport?: boolean
  iata?: string
}

/**
 * Instant 0ms offline gazetteer of world airports & major cities.
 * Used for exact airport detection, flight airport-to-airport snapping, and instant labels.
 */
const AIRPORTS: GazetteerEntry[] = [
  // India & South Asia
  { name: 'BLR Airport', city: 'Bengaluru', lat: 13.1986, lng: 77.7066, radiusKm: 9, isAirport: true, iata: 'BLR' },
  { name: 'GOX Airport', city: 'Goa', lat: 15.7318, lng: 73.8682, radiusKm: 9, isAirport: true, iata: 'GOX' },
  { name: 'GOI Airport', city: 'Goa', lat: 15.3808, lng: 73.8314, radiusKm: 8, isAirport: true, iata: 'GOI' },
  { name: 'BOM Airport', city: 'Mumbai', lat: 19.0896, lng: 72.8656, radiusKm: 9, isAirport: true, iata: 'BOM' },
  { name: 'DEL Airport', city: 'Delhi', lat: 28.5562, lng: 77.1000, radiusKm: 10, isAirport: true, iata: 'DEL' },
  { name: 'HYD Airport', city: 'Hyderabad', lat: 17.2403, lng: 78.4294, radiusKm: 9, isAirport: true, iata: 'HYD' },
  { name: 'MAA Airport', city: 'Chennai', lat: 12.9941, lng: 80.1709, radiusKm: 8, isAirport: true, iata: 'MAA' },
  { name: 'COK Airport', city: 'Kochi', lat: 10.1520, lng: 76.4019, radiusKm: 8, isAirport: true, iata: 'COK' },
  { name: 'TRV Airport', city: 'Thiruvananthapuram', lat: 8.4821, lng: 76.9201, radiusKm: 7, isAirport: true, iata: 'TRV' },
  { name: 'CCJ Airport', city: 'Kozhikode', lat: 11.1368, lng: 75.9553, radiusKm: 7, isAirport: true, iata: 'CCJ' },
  { name: 'CJB Airport', city: 'Coimbatore', lat: 11.0300, lng: 77.0434, radiusKm: 7, isAirport: true, iata: 'CJB' },
  { name: 'IXE Airport', city: 'Mangaluru', lat: 12.9613, lng: 74.8901, radiusKm: 8, isAirport: true, iata: 'IXE' },
  { name: 'MYQ Airport', city: 'Mysuru', lat: 12.2300, lng: 76.6500, radiusKm: 6, isAirport: true, iata: 'MYQ' },
  { name: 'HBX Airport', city: 'Hubballi', lat: 15.3617, lng: 75.0849, radiusKm: 7, isAirport: true, iata: 'HBX' },
  { name: 'CCU Airport', city: 'Kolkata', lat: 22.6547, lng: 88.4467, radiusKm: 9, isAirport: true, iata: 'CCU' },
  { name: 'PNQ Airport', city: 'Pune', lat: 18.5822, lng: 73.9197, radiusKm: 8, isAirport: true, iata: 'PNQ' },
  { name: 'AMD Airport', city: 'Ahmedabad', lat: 23.0772, lng: 72.6347, radiusKm: 8, isAirport: true, iata: 'AMD' },
  { name: 'JAI Airport', city: 'Jaipur', lat: 26.8242, lng: 75.8122, radiusKm: 8, isAirport: true, iata: 'JAI' },
  { name: 'CMB Airport', city: 'Colombo', lat: 7.1808, lng: 79.8841, radiusKm: 8, isAirport: true, iata: 'CMB' },
  { name: 'MLE Airport', city: 'Malé', lat: 4.1918, lng: 73.5291, radiusKm: 8, isAirport: true, iata: 'MLE' },
  { name: 'KTM Airport', city: 'Kathmandu', lat: 27.6966, lng: 85.3591, radiusKm: 8, isAirport: true, iata: 'KTM' },
  // Middle East & Turkey
  { name: 'Doha DOH', city: 'Doha', lat: 25.2731, lng: 51.6081, radiusKm: 11, isAirport: true, iata: 'DOH' },
  { name: 'Dubai DXB', city: 'Dubai', lat: 25.2532, lng: 55.3657, radiusKm: 10, isAirport: true, iata: 'DXB' },
  { name: 'Abu Dhabi AUH', city: 'Abu Dhabi', lat: 24.4330, lng: 54.6511, radiusKm: 10, isAirport: true, iata: 'AUH' },
  { name: 'Sharjah SHJ', city: 'Sharjah', lat: 25.3286, lng: 55.5172, radiusKm: 8, isAirport: true, iata: 'SHJ' },
  { name: 'Muscat MCT', city: 'Muscat', lat: 23.5933, lng: 58.2844, radiusKm: 9, isAirport: true, iata: 'MCT' },
  { name: 'Riyadh RUH', city: 'Riyadh', lat: 24.9576, lng: 46.6988, radiusKm: 10, isAirport: true, iata: 'RUH' },
  { name: 'Jeddah JED', city: 'Jeddah', lat: 21.6796, lng: 39.1565, radiusKm: 10, isAirport: true, iata: 'JED' },
  { name: 'Istanbul IST', city: 'Istanbul', lat: 41.2753, lng: 28.7519, radiusKm: 11, isAirport: true, iata: 'IST' },
  { name: 'Istanbul SAW', city: 'Istanbul', lat: 40.8986, lng: 29.3092, radiusKm: 9, isAirport: true, iata: 'SAW' },
  // Europe
  { name: 'Brussels BRU', city: 'Brussels', lat: 50.9010, lng: 4.4844, radiusKm: 9, isAirport: true, iata: 'BRU' },
  { name: 'Charleroi CRL', city: 'Charleroi', lat: 50.4592, lng: 4.4538, radiusKm: 8, isAirport: true, iata: 'CRL' },
  { name: 'Amsterdam AMS', city: 'Amsterdam', lat: 52.3105, lng: 4.7683, radiusKm: 9, isAirport: true, iata: 'AMS' },
  { name: 'Eindhoven EIN', city: 'Eindhoven', lat: 51.4501, lng: 5.3745, radiusKm: 8, isAirport: true, iata: 'EIN' },
  { name: 'Paris CDG', city: 'Paris', lat: 49.0097, lng: 2.5479, radiusKm: 10, isAirport: true, iata: 'CDG' },
  { name: 'Paris ORY', city: 'Paris', lat: 48.7262, lng: 2.3652, radiusKm: 8, isAirport: true, iata: 'ORY' },
  { name: 'London LHR', city: 'London', lat: 51.4700, lng: -0.4543, radiusKm: 10, isAirport: true, iata: 'LHR' },
  { name: 'London LGW', city: 'London', lat: 51.1537, lng: -0.1821, radiusKm: 8, isAirport: true, iata: 'LGW' },
  { name: 'London STN', city: 'London', lat: 51.8860, lng: 0.2389, radiusKm: 8, isAirport: true, iata: 'STN' },
  { name: 'Frankfurt FRA', city: 'Frankfurt', lat: 50.0379, lng: 8.5622, radiusKm: 10, isAirport: true, iata: 'FRA' },
  { name: 'Munich MUC', city: 'Munich', lat: 48.3537, lng: 11.7750, radiusKm: 9, isAirport: true, iata: 'MUC' },
  { name: 'Berlin BER', city: 'Berlin', lat: 52.3667, lng: 13.5033, radiusKm: 9, isAirport: true, iata: 'BER' },
  { name: 'Düsseldorf DUS', city: 'Düsseldorf', lat: 51.2895, lng: 6.7668, radiusKm: 8, isAirport: true, iata: 'DUS' },
  { name: 'Zurich ZRH', city: 'Zurich', lat: 47.4582, lng: 8.5555, radiusKm: 9, isAirport: true, iata: 'ZRH' },
  { name: 'Geneva GVA', city: 'Geneva', lat: 46.2381, lng: 6.1090, radiusKm: 8, isAirport: true, iata: 'GVA' },
  { name: 'Vienna VIE', city: 'Vienna', lat: 48.1103, lng: 16.5697, radiusKm: 9, isAirport: true, iata: 'VIE' },
  { name: 'Rome FCO', city: 'Rome', lat: 41.8003, lng: 12.2389, radiusKm: 9, isAirport: true, iata: 'FCO' },
  { name: 'Milan MXP', city: 'Milan', lat: 45.6306, lng: 8.7281, radiusKm: 9, isAirport: true, iata: 'MXP' },
  { name: 'Madrid MAD', city: 'Madrid', lat: 40.4983, lng: -3.5676, radiusKm: 10, isAirport: true, iata: 'MAD' },
  { name: 'Barcelona BCN', city: 'Barcelona', lat: 41.2974, lng: 2.0833, radiusKm: 9, isAirport: true, iata: 'BCN' },
  { name: 'Lisbon LIS', city: 'Lisbon', lat: 38.7742, lng: -9.1342, radiusKm: 8, isAirport: true, iata: 'LIS' },
  { name: 'Dublin DUB', city: 'Dublin', lat: 53.4264, lng: -6.2499, radiusKm: 8, isAirport: true, iata: 'DUB' },
  { name: 'Copenhagen CPH', city: 'Copenhagen', lat: 55.6180, lng: 12.6508, radiusKm: 8, isAirport: true, iata: 'CPH' },
  { name: 'Stockholm ARN', city: 'Stockholm', lat: 59.6519, lng: 17.9186, radiusKm: 9, isAirport: true, iata: 'ARN' },
  { name: 'Athens ATH', city: 'Athens', lat: 37.9364, lng: 23.9445, radiusKm: 9, isAirport: true, iata: 'ATH' },
  // Asia-Pacific & Americas
  { name: 'Singapore SIN', city: 'Singapore', lat: 1.3644, lng: 103.9915, radiusKm: 9, isAirport: true, iata: 'SIN' },
  { name: 'Bangkok BKK', city: 'Bangkok', lat: 13.6900, lng: 100.7501, radiusKm: 9, isAirport: true, iata: 'BKK' },
  { name: 'Kuala Lumpur KUL', city: 'Kuala Lumpur', lat: 2.7456, lng: 101.7072, radiusKm: 10, isAirport: true, iata: 'KUL' },
  { name: 'Bali DPS', city: 'Bali', lat: -8.7482, lng: 115.1672, radiusKm: 8, isAirport: true, iata: 'DPS' },
  { name: 'Tokyo HND', city: 'Tokyo', lat: 35.5494, lng: 139.7798, radiusKm: 9, isAirport: true, iata: 'HND' },
  { name: 'Tokyo NRT', city: 'Tokyo', lat: 35.7720, lng: 140.3929, radiusKm: 10, isAirport: true, iata: 'NRT' },
  { name: 'Hong Kong HKG', city: 'Hong Kong', lat: 22.3080, lng: 113.9185, radiusKm: 9, isAirport: true, iata: 'HKG' },
  { name: 'Seoul ICN', city: 'Seoul', lat: 37.4602, lng: 126.4407, radiusKm: 10, isAirport: true, iata: 'ICN' },
  { name: 'Sydney SYD', city: 'Sydney', lat: -33.9399, lng: 151.1753, radiusKm: 9, isAirport: true, iata: 'SYD' },
  { name: 'Melbourne MEL', city: 'Melbourne', lat: -37.6690, lng: 144.8410, radiusKm: 9, isAirport: true, iata: 'MEL' },
  { name: 'New York JFK', city: 'New York', lat: 40.6413, lng: -73.7781, radiusKm: 10, isAirport: true, iata: 'JFK' },
  { name: 'Newark EWR', city: 'New York', lat: 40.6895, lng: -74.1745, radiusKm: 9, isAirport: true, iata: 'EWR' },
  { name: 'San Francisco SFO', city: 'San Francisco', lat: 37.6213, lng: -122.3790, radiusKm: 9, isAirport: true, iata: 'SFO' },
  { name: 'Los Angeles LAX', city: 'Los Angeles', lat: 33.9416, lng: -118.4085, radiusKm: 9, isAirport: true, iata: 'LAX' },
  { name: 'Chicago ORD', city: 'Chicago', lat: 41.9742, lng: -87.9073, radiusKm: 10, isAirport: true, iata: 'ORD' },
  { name: 'Toronto YYZ', city: 'Toronto', lat: 43.6777, lng: -79.6248, radiusKm: 10, isAirport: true, iata: 'YYZ' },
]

const MAJOR_CITIES: GazetteerEntry[] = [
  { name: 'Bengaluru', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, radiusKm: 28 },
  { name: 'Kundapura', city: 'Kundapura', lat: 13.6213, lng: 74.6900, radiusKm: 18 },
  { name: 'Udupi', city: 'Udupi', lat: 13.3409, lng: 74.7421, radiusKm: 16 },
  { name: 'Mangaluru', city: 'Mangaluru', lat: 12.9141, lng: 74.8560, radiusKm: 20 },
  { name: 'Mysuru', city: 'Mysuru', lat: 12.2958, lng: 76.6394, radiusKm: 18 },
  { name: 'Mandrem', city: 'Mandrem', lat: 15.6550, lng: 73.7150, radiusKm: 8 },
  { name: 'North Goa', city: 'Goa', lat: 15.5800, lng: 73.7800, radiusKm: 24 },
  { name: 'Panaji', city: 'Goa', lat: 15.4909, lng: 73.8278, radiusKm: 16 },
  { name: 'Mumbai', city: 'Mumbai', lat: 19.0760, lng: 72.8777, radiusKm: 30 },
  { name: 'Delhi', city: 'Delhi', lat: 28.6139, lng: 77.2090, radiusKm: 32 },
  { name: 'Hyderabad', city: 'Hyderabad', lat: 17.3850, lng: 78.4867, radiusKm: 28 },
  { name: 'Chennai', city: 'Chennai', lat: 13.0827, lng: 80.2707, radiusKm: 26 },
  { name: 'Pune', city: 'Pune', lat: 18.5204, lng: 73.8567, radiusKm: 24 },
  { name: 'Kochi', city: 'Kochi', lat: 9.9312, lng: 76.2673, radiusKm: 20 },
  { name: 'Kolkata', city: 'Kolkata', lat: 22.5726, lng: 88.3639, radiusKm: 26 },
  { name: 'Doha', city: 'Doha', lat: 25.2854, lng: 51.5310, radiusKm: 24 },
  { name: 'Dubai', city: 'Dubai', lat: 25.2048, lng: 55.2708, radiusKm: 28 },
  { name: 'Ghent', city: 'Ghent', lat: 51.0543, lng: 3.7174, radiusKm: 16 },
  { name: 'Brussels', city: 'Brussels', lat: 50.8503, lng: 4.3517, radiusKm: 18 },
  { name: 'Antwerp', city: 'Antwerp', lat: 51.2194, lng: 4.4025, radiusKm: 16 },
  { name: 'Bruges', city: 'Bruges', lat: 51.2093, lng: 3.2247, radiusKm: 14 },
  { name: 'Paris', city: 'Paris', lat: 48.8566, lng: 2.3522, radiusKm: 26 },
  { name: 'Amsterdam', city: 'Amsterdam', lat: 52.3676, lng: 4.9041, radiusKm: 18 },
  { name: 'Zaandam', city: 'Zaandam', lat: 52.4420, lng: 4.8292, radiusKm: 6 },
  { name: 'Rotterdam', city: 'Rotterdam', lat: 51.9244, lng: 4.4777, radiusKm: 16 },
  { name: 'London', city: 'London', lat: 51.5072, lng: -0.1276, radiusKm: 30 },
  { name: 'Berlin', city: 'Berlin', lat: 52.5200, lng: 13.4050, radiusKm: 26 },
  { name: 'Munich', city: 'Munich', lat: 48.1351, lng: 11.5820, radiusKm: 22 },
  { name: 'Frankfurt', city: 'Frankfurt', lat: 50.1109, lng: 8.6821, radiusKm: 20 },
  { name: 'Zurich', city: 'Zurich', lat: 47.3769, lng: 8.5417, radiusKm: 18 },
  { name: 'Rome', city: 'Rome', lat: 41.9028, lng: 12.4964, radiusKm: 24 },
  { name: 'Milan', city: 'Milan', lat: 45.4642, lng: 9.1900, radiusKm: 22 },
  { name: 'Barcelona', city: 'Barcelona', lat: 41.3874, lng: 2.1686, radiusKm: 20 },
  { name: 'Madrid', city: 'Madrid', lat: 40.4168, lng: -3.7038, radiusKm: 24 },
  { name: 'Singapore', city: 'Singapore', lat: 1.3521, lng: 103.8198, radiusKm: 20 },
  { name: 'Bangkok', city: 'Bangkok', lat: 13.7563, lng: 100.5018, radiusKm: 28 },
  { name: 'Tokyo', city: 'Tokyo', lat: 35.6762, lng: 139.6503, radiusKm: 30 },
  { name: 'New York', city: 'New York', lat: 40.7128, lng: -74.0060, radiusKm: 30 },
  { name: 'San Francisco', city: 'San Francisco', lat: 37.7749, lng: -122.4194, radiusKm: 24 },
  { name: 'Los Angeles', city: 'Los Angeles', lat: 34.0522, lng: -118.2437, radiusKm: 32 },
  { name: 'Sydney', city: 'Sydney', lat: -33.8688, lng: 151.2093, radiusKm: 26 },
]

export interface GazetteerMatch {
  label: string
  city: string
  lat: number
  lng: number
  isAirport: boolean
  iata?: string
}

/**
 * Find the nearest known airport within `maxRadiusKm` (default 75 km for flight snapping
 * when phone GPS turned off/on at a city hotel or home instead of the runway).
 */
export function matchNearestAirport(
  coord: LatLngTuple,
  maxRadiusKm = 75,
): GazetteerMatch | null {
  let best: GazetteerEntry | null = null
  let bestDist = maxRadiusKm
  for (let i = 0; i < AIRPORTS.length; i++) {
    const a = AIRPORTS[i]
    const d = haversineKm(coord, [a.lat, a.lng])
    if (d <= bestDist) {
      bestDist = d
      best = a
    }
  }
  return best
    ? { label: best.name, city: best.city, lat: best.lat, lng: best.lng, isAirport: true, iata: best.iata }
    : null
}

/** Check if a coordinate matches a known airport (priority) or major city. */
export function matchGazetteer(coord: LatLngTuple): GazetteerMatch | null {
  let bestAirport: GazetteerEntry | null = null
  let bestAirportDist = Infinity
  for (let i = 0; i < AIRPORTS.length; i++) {
    const a = AIRPORTS[i]
    const d = haversineKm(coord, [a.lat, a.lng])
    if (d <= a.radiusKm && d < bestAirportDist) {
      bestAirportDist = d
      bestAirport = a
    }
  }
  if (bestAirport) {
    return {
      label: bestAirport.name,
      city: bestAirport.city,
      lat: bestAirport.lat,
      lng: bestAirport.lng,
      isAirport: true,
      iata: bestAirport.iata,
    }
  }
  let best: GazetteerEntry | null = null
  let bestDist = Infinity
  for (let i = 0; i < MAJOR_CITIES.length; i++) {
    const c = MAJOR_CITIES[i]
    const d = haversineKm(coord, [c.lat, c.lng])
    if (d <= c.radiusKm && d < bestDist) {
      best = c
      bestDist = d
    }
  }
  return best ? { label: best.name, city: best.city, lat: best.lat, lng: best.lng, isAirport: false } : null
}

/** Detect if a leg's endpoints or label involve an airport (for guaranteed Best Pick inclusion). */
export function isAirportRelatedLeg(leg: {
  mode: string
  coords: LatLngTuple[]
  cityStart?: string
  cityEnd?: string
  label: string
}): boolean {
  if (leg.mode === 'FLYING') return true
  if (/\b(airport|doh|blr|gox|goi|bru|ams|cdg|ory|lhr|dxb|sin|bom|del|hyd|maa|cok|ixe|fra|ist|jfk|sfo|lax)\b/i.test(`${leg.cityStart || ''} ${leg.cityEnd || ''} ${leg.label}`)) {
    return true
  }
  if (leg.coords.length >= 2) {
    const s = matchGazetteer(leg.coords[0])
    const e = matchGazetteer(leg.coords[leg.coords.length - 1])
    if (s?.isAirport || e?.isAirport) return true
  }
  return false
}
