import { haversineKm, isValidLatLng, normalizeLng } from './geometry'
import type { LatLngTuple } from './types'

export interface GazetteerEntry {
  name: string
  city: string
  lat: number
  lng: number
  radiusKm: number
  isAirport: true
  iata: string
}

/**
 * Curated global IATA airport reference catalog for snapping flight endpoints.
 * Non-airport cities, towns, neighborhoods, and tourist landmarks are resolved
 * dynamically from the user's timeline data, reverse geocoding, and Wikipedia GeoSearch.
 */
const AIRPORTS: GazetteerEntry[] = [
  // South & Southeast Asia
  { name: 'Bengaluru BLR', city: 'Bengaluru', lat: 13.1986, lng: 77.7066, radiusKm: 9, isAirport: true, iata: 'BLR' },
  { name: 'Goa GOX', city: 'Goa', lat: 15.7318, lng: 73.8682, radiusKm: 9, isAirport: true, iata: 'GOX' },
  { name: 'Goa GOI', city: 'Goa', lat: 15.3808, lng: 73.8314, radiusKm: 8, isAirport: true, iata: 'GOI' },
  { name: 'Mumbai BOM', city: 'Mumbai', lat: 19.0896, lng: 72.8656, radiusKm: 9, isAirport: true, iata: 'BOM' },
  { name: 'Delhi DEL', city: 'Delhi', lat: 28.5562, lng: 77.1000, radiusKm: 10, isAirport: true, iata: 'DEL' },
  { name: 'Hyderabad HYD', city: 'Hyderabad', lat: 17.2403, lng: 78.4294, radiusKm: 9, isAirport: true, iata: 'HYD' },
  { name: 'Chennai MAA', city: 'Chennai', lat: 12.9941, lng: 80.1709, radiusKm: 8, isAirport: true, iata: 'MAA' },
  { name: 'Kochi COK', city: 'Kochi', lat: 10.1520, lng: 76.4019, radiusKm: 8, isAirport: true, iata: 'COK' },
  { name: 'Thiruvananthapuram TRV', city: 'Thiruvananthapuram', lat: 8.4821, lng: 76.9201, radiusKm: 7, isAirport: true, iata: 'TRV' },
  { name: 'Kozhikode CCJ', city: 'Kozhikode', lat: 11.1368, lng: 75.9553, radiusKm: 7, isAirport: true, iata: 'CCJ' },
  { name: 'Coimbatore CJB', city: 'Coimbatore', lat: 11.0300, lng: 77.0434, radiusKm: 7, isAirport: true, iata: 'CJB' },
  { name: 'Mangaluru IXE', city: 'Mangaluru', lat: 12.9613, lng: 74.8901, radiusKm: 8, isAirport: true, iata: 'IXE' },
  { name: 'Mysuru MYQ', city: 'Mysuru', lat: 12.2300, lng: 76.6500, radiusKm: 6, isAirport: true, iata: 'MYQ' },
  { name: 'Hubballi HBX', city: 'Hubballi', lat: 15.3617, lng: 75.0849, radiusKm: 7, isAirport: true, iata: 'HBX' },
  { name: 'Kolkata CCU', city: 'Kolkata', lat: 22.6547, lng: 88.4467, radiusKm: 9, isAirport: true, iata: 'CCU' },
  { name: 'Pune PNQ', city: 'Pune', lat: 18.5822, lng: 73.9197, radiusKm: 8, isAirport: true, iata: 'PNQ' },
  { name: 'Ahmedabad AMD', city: 'Ahmedabad', lat: 23.0772, lng: 72.6347, radiusKm: 8, isAirport: true, iata: 'AMD' },
  { name: 'Jaipur JAI', city: 'Jaipur', lat: 26.8242, lng: 75.8122, radiusKm: 8, isAirport: true, iata: 'JAI' },
  { name: 'Colombo CMB', city: 'Colombo', lat: 7.1808, lng: 79.8841, radiusKm: 8, isAirport: true, iata: 'CMB' },
  { name: 'Malé MLE', city: 'Malé', lat: 4.1918, lng: 73.5291, radiusKm: 8, isAirport: true, iata: 'MLE' },
  { name: 'Kathmandu KTM', city: 'Kathmandu', lat: 27.6966, lng: 85.3591, radiusKm: 8, isAirport: true, iata: 'KTM' },
  { name: 'Singapore SIN', city: 'Singapore', lat: 1.3644, lng: 103.9915, radiusKm: 9, isAirport: true, iata: 'SIN' },
  { name: 'Bangkok BKK', city: 'Bangkok', lat: 13.6900, lng: 100.7501, radiusKm: 9, isAirport: true, iata: 'BKK' },
  { name: 'Kuala Lumpur KUL', city: 'Kuala Lumpur', lat: 2.7456, lng: 101.7072, radiusKm: 10, isAirport: true, iata: 'KUL' },
  { name: 'Bali DPS', city: 'Bali', lat: -8.7482, lng: 115.1672, radiusKm: 8, isAirport: true, iata: 'DPS' },
  { name: 'Ho Chi Minh City SGN', city: 'Ho Chi Minh City', lat: 10.8185, lng: 106.6520, radiusKm: 9, isAirport: true, iata: 'SGN' },
  { name: 'Hanoi HAN', city: 'Hanoi', lat: 21.2212, lng: 105.8072, radiusKm: 9, isAirport: true, iata: 'HAN' },
  { name: 'Da Nang DAD', city: 'Da Nang', lat: 16.0439, lng: 108.1994, radiusKm: 8, isAirport: true, iata: 'DAD' },
  { name: 'Manila MNL', city: 'Manila', lat: 14.5086, lng: 121.0194, radiusKm: 9, isAirport: true, iata: 'MNL' },
  // Middle East & Africa
  { name: 'Doha DOH', city: 'Doha', lat: 25.2731, lng: 51.6081, radiusKm: 11, isAirport: true, iata: 'DOH' },
  { name: 'Dubai DXB', city: 'Dubai', lat: 25.2532, lng: 55.3657, radiusKm: 10, isAirport: true, iata: 'DXB' },
  { name: 'Abu Dhabi AUH', city: 'Abu Dhabi', lat: 24.4330, lng: 54.6511, radiusKm: 10, isAirport: true, iata: 'AUH' },
  { name: 'Sharjah SHJ', city: 'Sharjah', lat: 25.3286, lng: 55.5172, radiusKm: 8, isAirport: true, iata: 'SHJ' },
  { name: 'Muscat MCT', city: 'Muscat', lat: 23.5933, lng: 58.2844, radiusKm: 9, isAirport: true, iata: 'MCT' },
  { name: 'Riyadh RUH', city: 'Riyadh', lat: 24.9576, lng: 46.6988, radiusKm: 10, isAirport: true, iata: 'RUH' },
  { name: 'Jeddah JED', city: 'Jeddah', lat: 21.6796, lng: 39.1565, radiusKm: 10, isAirport: true, iata: 'JED' },
  { name: 'Istanbul IST', city: 'Istanbul', lat: 41.2753, lng: 28.7519, radiusKm: 11, isAirport: true, iata: 'IST' },
  { name: 'Istanbul SAW', city: 'Istanbul', lat: 40.8986, lng: 29.3092, radiusKm: 9, isAirport: true, iata: 'SAW' },
  { name: 'Cairo CAI', city: 'Cairo', lat: 30.1219, lng: 31.4056, radiusKm: 10, isAirport: true, iata: 'CAI' },
  { name: 'Casablanca CMN', city: 'Casablanca', lat: 33.3675, lng: -7.5898, radiusKm: 9, isAirport: true, iata: 'CMN' },
  { name: 'Nairobi NBO', city: 'Nairobi', lat: -1.3192, lng: 36.9278, radiusKm: 9, isAirport: true, iata: 'NBO' },
  { name: 'Johannesburg JNB', city: 'Johannesburg', lat: -26.1392, lng: 28.2460, radiusKm: 10, isAirport: true, iata: 'JNB' },
  { name: 'Cape Town CPT', city: 'Cape Town', lat: -33.9715, lng: 18.6021, radiusKm: 9, isAirport: true, iata: 'CPT' },
  // Europe
  { name: 'Brussels BRU', city: 'Brussels', lat: 50.9010, lng: 4.4844, radiusKm: 9, isAirport: true, iata: 'BRU' },
  { name: 'Charleroi CRL', city: 'Charleroi', lat: 50.4592, lng: 4.4538, radiusKm: 8, isAirport: true, iata: 'CRL' },
  { name: 'Amsterdam AMS', city: 'Amsterdam', lat: 52.3105, lng: 4.7683, radiusKm: 9, isAirport: true, iata: 'AMS' },
  { name: 'Eindhoven EIN', city: 'Eindhoven', lat: 51.4501, lng: 5.3745, radiusKm: 8, isAirport: true, iata: 'EIN' },
  { name: 'Paris CDG', city: 'Paris', lat: 49.0097, lng: 2.5479, radiusKm: 10, isAirport: true, iata: 'CDG' },
  { name: 'Paris ORY', city: 'Paris', lat: 48.7262, lng: 2.3652, radiusKm: 8, isAirport: true, iata: 'ORY' },
  { name: 'Nice NCE', city: 'Nice', lat: 43.6584, lng: 7.2159, radiusKm: 8, isAirport: true, iata: 'NCE' },
  { name: 'London LHR', city: 'London', lat: 51.4700, lng: -0.4543, radiusKm: 10, isAirport: true, iata: 'LHR' },
  { name: 'London LGW', city: 'London', lat: 51.1537, lng: -0.1821, radiusKm: 8, isAirport: true, iata: 'LGW' },
  { name: 'London STN', city: 'London', lat: 51.8860, lng: 0.2389, radiusKm: 8, isAirport: true, iata: 'STN' },
  { name: 'Manchester MAN', city: 'Manchester', lat: 53.3537, lng: -2.2750, radiusKm: 8, isAirport: true, iata: 'MAN' },
  { name: 'Edinburgh EDI', city: 'Edinburgh', lat: 55.9508, lng: -3.3615, radiusKm: 8, isAirport: true, iata: 'EDI' },
  { name: 'Frankfurt FRA', city: 'Frankfurt', lat: 50.0379, lng: 8.5622, radiusKm: 10, isAirport: true, iata: 'FRA' },
  { name: 'Munich MUC', city: 'Munich', lat: 48.3537, lng: 11.7750, radiusKm: 9, isAirport: true, iata: 'MUC' },
  { name: 'Berlin BER', city: 'Berlin', lat: 52.3667, lng: 13.5033, radiusKm: 9, isAirport: true, iata: 'BER' },
  { name: 'Düsseldorf DUS', city: 'Düsseldorf', lat: 51.2895, lng: 6.7668, radiusKm: 8, isAirport: true, iata: 'DUS' },
  { name: 'Zurich ZRH', city: 'Zurich', lat: 47.4582, lng: 8.5555, radiusKm: 9, isAirport: true, iata: 'ZRH' },
  { name: 'Geneva GVA', city: 'Geneva', lat: 46.2381, lng: 6.1090, radiusKm: 8, isAirport: true, iata: 'GVA' },
  { name: 'Vienna VIE', city: 'Vienna', lat: 48.1103, lng: 16.5697, radiusKm: 9, isAirport: true, iata: 'VIE' },
  { name: 'Prague PRG', city: 'Prague', lat: 50.1008, lng: 14.2600, radiusKm: 8, isAirport: true, iata: 'PRG' },
  { name: 'Warsaw WAW', city: 'Warsaw', lat: 52.1657, lng: 20.9671, radiusKm: 9, isAirport: true, iata: 'WAW' },
  { name: 'Rome FCO', city: 'Rome', lat: 41.8003, lng: 12.2389, radiusKm: 9, isAirport: true, iata: 'FCO' },
  { name: 'Milan MXP', city: 'Milan', lat: 45.6306, lng: 8.7281, radiusKm: 9, isAirport: true, iata: 'MXP' },
  { name: 'Venice VCE', city: 'Venice', lat: 45.5053, lng: 12.3519, radiusKm: 8, isAirport: true, iata: 'VCE' },
  { name: 'Madrid MAD', city: 'Madrid', lat: 40.4983, lng: -3.5676, radiusKm: 10, isAirport: true, iata: 'MAD' },
  { name: 'Barcelona BCN', city: 'Barcelona', lat: 41.2974, lng: 2.0833, radiusKm: 9, isAirport: true, iata: 'BCN' },
  { name: 'Lisbon LIS', city: 'Lisbon', lat: 38.7742, lng: -9.1342, radiusKm: 8, isAirport: true, iata: 'LIS' },
  { name: 'Dublin DUB', city: 'Dublin', lat: 53.4264, lng: -6.2499, radiusKm: 8, isAirport: true, iata: 'DUB' },
  { name: 'Copenhagen CPH', city: 'Copenhagen', lat: 55.6180, lng: 12.6508, radiusKm: 8, isAirport: true, iata: 'CPH' },
  { name: 'Oslo OSL', city: 'Oslo', lat: 60.1939, lng: 11.1004, radiusKm: 9, isAirport: true, iata: 'OSL' },
  { name: 'Stockholm ARN', city: 'Stockholm', lat: 59.6519, lng: 17.9186, radiusKm: 9, isAirport: true, iata: 'ARN' },
  { name: 'Helsinki HEL', city: 'Helsinki', lat: 60.3172, lng: 24.9633, radiusKm: 9, isAirport: true, iata: 'HEL' },
  { name: 'Athens ATH', city: 'Athens', lat: 37.9364, lng: 23.9445, radiusKm: 9, isAirport: true, iata: 'ATH' },
  // East Asia & Oceania
  { name: 'Tokyo HND', city: 'Tokyo', lat: 35.5494, lng: 139.7798, radiusKm: 9, isAirport: true, iata: 'HND' },
  { name: 'Tokyo NRT', city: 'Tokyo', lat: 35.7720, lng: 140.3929, radiusKm: 10, isAirport: true, iata: 'NRT' },
  { name: 'Osaka KIX', city: 'Osaka', lat: 34.4320, lng: 135.2304, radiusKm: 9, isAirport: true, iata: 'KIX' },
  { name: 'Beijing PEK', city: 'Beijing', lat: 40.0799, lng: 116.6031, radiusKm: 11, isAirport: true, iata: 'PEK' },
  { name: 'Shanghai PVG', city: 'Shanghai', lat: 31.1443, lng: 121.8083, radiusKm: 10, isAirport: true, iata: 'PVG' },
  { name: 'Taipei TPE', city: 'Taipei', lat: 25.0777, lng: 121.2328, radiusKm: 9, isAirport: true, iata: 'TPE' },
  { name: 'Hong Kong HKG', city: 'Hong Kong', lat: 22.3080, lng: 113.9185, radiusKm: 9, isAirport: true, iata: 'HKG' },
  { name: 'Seoul ICN', city: 'Seoul', lat: 37.4602, lng: 126.4407, radiusKm: 10, isAirport: true, iata: 'ICN' },
  { name: 'Sydney SYD', city: 'Sydney', lat: -33.9399, lng: 151.1753, radiusKm: 9, isAirport: true, iata: 'SYD' },
  { name: 'Melbourne MEL', city: 'Melbourne', lat: -37.6690, lng: 144.8410, radiusKm: 9, isAirport: true, iata: 'MEL' },
  { name: 'Auckland AKL', city: 'Auckland', lat: -37.0082, lng: 174.7850, radiusKm: 9, isAirport: true, iata: 'AKL' },
  // Americas
  { name: 'New York JFK', city: 'New York', lat: 40.6413, lng: -73.7781, radiusKm: 10, isAirport: true, iata: 'JFK' },
  { name: 'Newark EWR', city: 'New York', lat: 40.6895, lng: -74.1745, radiusKm: 9, isAirport: true, iata: 'EWR' },
  { name: 'Boston BOS', city: 'Boston', lat: 42.3656, lng: -71.0096, radiusKm: 9, isAirport: true, iata: 'BOS' },
  { name: 'Philadelphia PHL', city: 'Philadelphia', lat: 39.8729, lng: -75.2437, radiusKm: 9, isAirport: true, iata: 'PHL' },
  { name: 'Miami MIA', city: 'Miami', lat: 25.7959, lng: -80.2870, radiusKm: 9, isAirport: true, iata: 'MIA' },
  { name: 'Atlanta ATL', city: 'Atlanta', lat: 33.6407, lng: -84.4277, radiusKm: 10, isAirport: true, iata: 'ATL' },
  { name: 'Chicago ORD', city: 'Chicago', lat: 41.9742, lng: -87.9073, radiusKm: 10, isAirport: true, iata: 'ORD' },
  { name: 'Dallas DFW', city: 'Dallas', lat: 32.8998, lng: -97.0403, radiusKm: 11, isAirport: true, iata: 'DFW' },
  { name: 'Denver DEN', city: 'Denver', lat: 39.8561, lng: -104.6737, radiusKm: 11, isAirport: true, iata: 'DEN' },
  { name: 'Seattle SEA', city: 'Seattle', lat: 47.4502, lng: -122.3088, radiusKm: 9, isAirport: true, iata: 'SEA' },
  { name: 'San Francisco SFO', city: 'San Francisco', lat: 37.6213, lng: -122.3790, radiusKm: 9, isAirport: true, iata: 'SFO' },
  { name: 'Los Angeles LAX', city: 'Los Angeles', lat: 33.9416, lng: -118.4085, radiusKm: 9, isAirport: true, iata: 'LAX' },
  { name: 'Toronto YYZ', city: 'Toronto', lat: 43.6777, lng: -79.6248, radiusKm: 10, isAirport: true, iata: 'YYZ' },
  { name: 'Mexico City MEX', city: 'Mexico City', lat: 19.4361, lng: -99.0719, radiusKm: 9, isAirport: true, iata: 'MEX' },
  { name: 'Bogotá BOG', city: 'Bogotá', lat: 4.7016, lng: -74.1469, radiusKm: 9, isAirport: true, iata: 'BOG' },
  { name: 'Lima LIM', city: 'Lima', lat: -12.0219, lng: -77.1143, radiusKm: 9, isAirport: true, iata: 'LIM' },
  { name: 'Santiago SCL', city: 'Santiago', lat: -33.3930, lng: -70.7858, radiusKm: 9, isAirport: true, iata: 'SCL' },
  { name: 'São Paulo GRU', city: 'São Paulo', lat: -23.4356, lng: -46.4731, radiusKm: 10, isAirport: true, iata: 'GRU' },
  { name: 'Buenos Aires EZE', city: 'Buenos Aires', lat: -34.8222, lng: -58.5358, radiusKm: 10, isAirport: true, iata: 'EZE' },
]

const AIRPORT_IATA_SET = new Set(AIRPORTS.map((a) => a.iata))

export interface GazetteerMatch {
  label: string
  city: string
  lat: number
  lng: number
  isAirport: boolean
  iata?: string
}

function normalizeCoord(coord: LatLngTuple): LatLngTuple | null {
  if (!coord || !Number.isFinite(coord[0]) || !Number.isFinite(coord[1])) return null
  const lng = normalizeLng(coord[1])
  if (!isValidLatLng(coord[0], lng)) return null
  return [coord[0], lng]
}

/** Find the nearest international airport within `maxRadiusKm` for exact flight endpoint snapping. */
export function matchNearestAirport(coord: LatLngTuple, maxRadiusKm = 30): GazetteerMatch | null {
  const norm = normalizeCoord(coord)
  if (!norm || !Number.isFinite(maxRadiusKm) || maxRadiusKm <= 0) return null
  let best: GazetteerEntry | null = null
  let bestDist = maxRadiusKm
  for (let i = 0; i < AIRPORTS.length; i++) {
    const a = AIRPORTS[i]
    const d = haversineKm(norm, [a.lat, a.lng])
    if (d <= bestDist) {
      bestDist = d
      best = a
    }
  }
  return best
    ? { label: best.name, city: best.city, lat: best.lat, lng: best.lng, isAirport: true, iata: best.iata }
    : null
}

/** Exact airport terminal match (non-airport cities/towns are resolved dynamically). */
export function matchGazetteer(coord: LatLngTuple): GazetteerMatch | null {
  const norm = normalizeCoord(coord)
  if (!norm) return null
  let bestAirport: GazetteerEntry | null = null
  let bestDist = Infinity
  for (let i = 0; i < AIRPORTS.length; i++) {
    const a = AIRPORTS[i]
    const d = haversineKm(norm, [a.lat, a.lng])
    if (d <= a.radiusKm && d < bestDist) {
      bestDist = d
      bestAirport = a
    }
  }
  return bestAirport
    ? {
        label: bestAirport.name,
        city: bestAirport.city,
        lat: bestAirport.lat,
        lng: bestAirport.lng,
        isAirport: true,
        iata: bestAirport.iata,
      }
    : null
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
  const text = `${leg.cityStart || ''} ${leg.cityEnd || ''} ${leg.label}`
  if (/\bairport\b/i.test(text)) return true
  const upperTokens = text.match(/\b[A-Z]{3}\b/g)
  if (upperTokens && upperTokens.some((tok) => AIRPORT_IATA_SET.has(tok))) {
    return true
  }
  if (leg.coords.length >= 2) {
    const s = matchGazetteer(leg.coords[0])
    const e = matchGazetteer(leg.coords[leg.coords.length - 1])
    if (s?.isAirport || e?.isAirport) return true
  }
  return false
}
