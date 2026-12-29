import { useEffect, useRef, useState } from 'react'
import { Pause, Play, RotateCcw } from 'lucide-react'
import { clamp, latToWorldY, lngToWorldX, TILE_SIZE } from '../lib/camera'
import { cn } from '../lib/cn'
import {
  buildFlightArc,
  haversineKm,
  sampleAtProgress,
  smootherstep,
  unwrapDeltaLng,
} from '../lib/geometry'
import { drawRasterLayer, drawVectorBase } from '../lib/mapBaseLayers'
import { RasterTileCache, type TileSourceId } from '../lib/tileCache'
import { drawTransportTracker } from '../lib/transportTracker'
import type { LatLngTuple, TransportType } from '../lib/types'

interface DemoStop {
  name: string
  region: string
  coord: LatLngTuple
  month: string
  transport: TransportType
  color: string
  dur: number
  via: string
  /** True for short walk/bike/bus sub-stops shown cleanly only when zoomed into a cluster. */
  local?: boolean
}

/** Antimeridian-safe haversine for unwrapped continuous arc points (wraps lng into [-180, 180]). */
function wrapLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180
}

function buildSafeCumDist(pts: LatLngTuple[]): Float64Array {
  const cum = new Float64Array(pts.length)
  for (let i = 1; i < pts.length; i++) {
    const a: LatLngTuple = [pts[i - 1][0], wrapLng(pts[i - 1][1])]
    const b: LatLngTuple = [pts[i][0], wrapLng(pts[i][1])]
    cum[i] = cum[i - 1] + haversineKm(a, b)
  }
  return cum
}

/**
 * 100% realistic 360° world-tour endless loop of underrated places (no user data,
 * zero impossible flights, ALL 7 modes: car, bus, train, flight, ferry, bike, walk):
 *   India: Jog Falls → Murudeshwar → Hampi → Dhanushkodi → Spiti Valley → Ziro Valley
 *   SE Asia: Luang Prabang → Hoi An → Raja Ampat
 *   Japan: Yakushima → Kanazawa → Shirakawa-go
 *   South Korea: Gyeongju → Jeju & Udo Island
 *   Americas: Vancouver Island → San Pedro de Atacama (Chile)
 *   Africa, Europe, Caucasus & Central Asia: Chefchaouen (Morocco) → Kotor → Tbilisi → Samarkand
 *   Returns via DXB → IXE (Mangaluru) → Jog Falls
 */
const DEMO_STOPS: DemoStop[] = [
  // India — Karnataka cluster
  {
    name: 'Jog Falls',
    region: 'Karnataka',
    coord: [14.2294, 74.8124],
    month: 'Jan',
    transport: 'walk',
    color: '#a3e635',
    dur: 1.4,
    via: 'Waterfall overlook walk',
  },
  {
    name: 'Raja Trail',
    region: 'Jog Falls',
    coord: [14.2248, 74.8101],
    month: 'Jan',
    transport: 'car',
    color: '#34d399',
    dur: 1.9,
    via: 'Western Ghats drive',
    local: true,
  },
  {
    name: 'Murudeshwar',
    region: 'Karnataka',
    coord: [14.0938, 74.484],
    month: 'Jan',
    transport: 'walk',
    color: '#a3e635',
    dur: 1.3,
    via: 'Shiva temple walk',
  },
  {
    name: 'Shiva Statue',
    region: 'Murudeshwar',
    coord: [14.0942, 74.4876],
    month: 'Jan',
    transport: 'car',
    color: '#22d3ee',
    dur: 2.0,
    via: 'NH 67 across Karnataka',
    local: true,
  },
  {
    name: 'Hampi Bazaar',
    region: 'Karnataka',
    coord: [15.335, 76.46],
    month: 'Jan',
    transport: 'bike',
    color: '#facc15',
    dur: 1.5,
    via: 'Heritage ruin cycle',
  },
  {
    name: 'Vittala Temple',
    region: 'Hampi',
    coord: [15.3418, 76.475],
    month: 'Jan',
    transport: 'walk',
    color: '#a3e635',
    dur: 1.3,
    via: 'Stone chariot trail',
    local: true,
  },
  {
    name: 'Tungabhadra',
    region: 'Hampi',
    coord: [15.3396, 76.4658],
    month: 'Jan',
    transport: 'train',
    color: '#fbbf24',
    dur: 1.9,
    via: 'Hosapete–BLR Express',
    local: true,
  },
  {
    name: 'Bengaluru',
    region: 'BLR Airport',
    coord: [13.1986, 77.7066],
    month: 'Feb',
    transport: 'flight',
    color: '#e879f9',
    dur: 1.7,
    via: 'BLR → IXM',
  },

  // South India
  {
    name: 'Madurai',
    region: 'IXM Airport',
    coord: [9.8345, 78.0934],
    month: 'Feb',
    transport: 'bus',
    color: '#fb923c',
    dur: 1.8,
    via: 'TNSTC public bus',
  },
  {
    name: 'Rameswaram',
    region: 'Tamil Nadu',
    coord: [9.2876, 79.3129],
    month: 'Feb',
    transport: 'bus',
    color: '#fb923c',
    dur: 1.4,
    via: 'Shuttle to Land’s End',
  },
  {
    name: 'Dhanushkodi',
    region: 'Tamil Nadu',
    coord: [9.1795, 79.4182],
    month: 'Feb',
    transport: 'car',
    color: '#34d399',
    dur: 1.5,
    via: 'Back to Madurai IXM',
  },
  {
    name: 'Madurai',
    region: 'IXM Airport',
    coord: [9.8345, 78.0934],
    month: 'Feb',
    transport: 'flight',
    color: '#22d3ee',
    dur: 2.0,
    via: 'IXM → DEL',
  },

  // North India — Spiti Valley
  {
    name: 'Delhi',
    region: 'DEL Airport',
    coord: [28.5562, 77.1],
    month: 'Mar',
    transport: 'flight',
    color: '#e879f9',
    dur: 1.7,
    via: 'DEL → KUU mountain hop',
  },
  {
    name: 'Kullu',
    region: 'KUU Airport',
    coord: [31.8767, 77.1544],
    month: 'Mar',
    transport: 'car',
    color: '#fbbf24',
    dur: 2.0,
    via: 'Atal Tunnel & Kunzum',
  },
  {
    name: 'Spiti Valley',
    region: 'Kaza · HP',
    coord: [32.2266, 78.0715],
    month: 'Mar',
    transport: 'bus',
    color: '#fb923c',
    dur: 1.5,
    via: 'HRTC hill bus',
  },
  {
    name: 'Key Monastery',
    region: 'Spiti Valley',
    coord: [32.2979, 78.0119],
    month: 'Mar',
    transport: 'car',
    color: '#fbbf24',
    dur: 1.9,
    via: 'Kinnaur–Shimla highway',
    local: true,
  },
  {
    name: 'Chandigarh',
    region: 'IXC Airport',
    coord: [30.6735, 76.7885],
    month: 'Mar',
    transport: 'flight',
    color: '#22d3ee',
    dur: 2.0,
    via: 'IXC → GAU',
  },

  // Northeast India — Ziro Valley
  {
    name: 'Guwahati',
    region: 'GAU · Assam',
    coord: [26.1061, 91.5859],
    month: 'Apr',
    transport: 'train',
    color: '#fbbf24',
    dur: 1.8,
    via: 'Donyi Polo Express',
  },
  {
    name: 'Naharlagun',
    region: 'Arunachal',
    coord: [27.1021, 93.6948],
    month: 'Apr',
    transport: 'bus',
    color: '#fb923c',
    dur: 1.6,
    via: 'Shared hill bus',
  },
  {
    name: 'Ziro Valley',
    region: 'Arunachal',
    coord: [27.5449, 93.8197],
    month: 'Apr',
    transport: 'bike',
    color: '#facc15',
    dur: 1.5,
    via: 'Apatani paddy ride',
  },
  {
    name: 'Hong Village',
    region: 'Ziro Valley',
    coord: [27.5818, 93.835],
    month: 'Apr',
    transport: 'car',
    color: '#34d399',
    dur: 1.4,
    via: 'To Hollongi airport',
    local: true,
  },
  {
    name: 'Itanagar',
    region: 'HGI Airport',
    coord: [26.9739, 93.6524],
    month: 'Apr',
    transport: 'flight',
    color: '#22d3ee',
    dur: 1.7,
    via: 'HGI → CCU',
  },

  // Southeast Asia — Laos, Vietnam & Raja Ampat
  {
    name: 'Kolkata',
    region: 'CCU Airport',
    coord: [22.6547, 88.4467],
    month: 'May',
    transport: 'flight',
    color: '#e879f9',
    dur: 1.8,
    via: 'CCU → BKK',
  },
  {
    name: 'Bangkok',
    region: 'BKK Airport',
    coord: [13.69, 100.7501],
    month: 'May',
    transport: 'flight',
    color: '#22d3ee',
    dur: 1.7,
    via: 'BKK → LPQ',
  },
  {
    name: 'Luang Prabang',
    region: 'Laos',
    coord: [19.8833, 102.1347],
    month: 'May',
    transport: 'walk',
    color: '#a3e635',
    dur: 1.3,
    via: 'Sunrise temple walk',
  },
  {
    name: 'Mount Phousi',
    region: 'Luang Prabang',
    coord: [19.8891, 102.1349],
    month: 'May',
    transport: 'train',
    color: '#fbbf24',
    dur: 1.8,
    via: 'Laos–China HSR',
    local: true,
  },
  {
    name: 'Vientiane',
    region: 'VTE Airport',
    coord: [17.9757, 102.6331],
    month: 'May',
    transport: 'flight',
    color: '#22d3ee',
    dur: 1.7,
    via: 'VTE → DAD',
  },
  {
    name: 'Da Nang',
    region: 'DAD Airport',
    coord: [16.0439, 108.1991],
    month: 'May',
    transport: 'bus',
    color: '#fb923c',
    dur: 1.4,
    via: 'Public bus to Hoi An',
  },
  {
    name: 'Hoi An',
    region: 'Vietnam',
    coord: [15.8801, 108.338],
    month: 'May',
    transport: 'bike',
    color: '#facc15',
    dur: 1.5,
    via: 'Rice-paddy bicycle',
  },
  {
    name: 'An Bang Beach',
    region: 'Hoi An',
    coord: [15.9136, 108.3396],
    month: 'May',
    transport: 'car',
    color: '#34d399',
    dur: 1.3,
    via: 'Back to DAD airport',
    local: true,
  },
  {
    name: 'Da Nang',
    region: 'DAD Airport',
    coord: [16.0439, 108.1991],
    month: 'Jun',
    transport: 'flight',
    color: '#e879f9',
    dur: 1.9,
    via: 'DAD → SIN',
  },
  {
    name: 'Singapore',
    region: 'SIN Airport',
    coord: [1.3644, 103.9915],
    month: 'Jun',
    transport: 'flight',
    color: '#22d3ee',
    dur: 1.7,
    via: 'SIN → CGK',
  },
  {
    name: 'Jakarta',
    region: 'CGK Airport',
    coord: [-6.1256, 106.6559],
    month: 'Jun',
    transport: 'flight',
    color: '#f59e0b',
    dur: 2.1,
    via: 'CGK → SOQ',
  },
  {
    name: 'Sorong',
    region: 'SOQ · W. Papua',
    coord: [-0.892, 131.2877],
    month: 'Jun',
    transport: 'ferry',
    color: '#38bdf8',
    dur: 1.9,
    via: 'Dampier Strait ferry',
  },
  {
    name: 'Raja Ampat',
    region: 'Indonesia',
    coord: [-0.2346, 130.5149],
    month: 'Jun',
    transport: 'ferry',
    color: '#38bdf8',
    dur: 1.4,
    via: 'Ferry back to SOQ',
  },
  {
    name: 'Sorong',
    region: 'SOQ · W. Papua',
    coord: [-0.892, 131.2877],
    month: 'Jun',
    transport: 'flight',
    color: '#e879f9',
    dur: 2.1,
    via: 'SOQ → KUL',
  },
  {
    name: 'Kuala Lumpur',
    region: 'KUL Airport',
    coord: [2.7456, 101.7099],
    month: 'Jul',
    transport: 'flight',
    color: '#22d3ee',
    dur: 2.2,
    via: 'KUL → FUK',
  },

  // Japan (underrated!) — Yakushima, Kanazawa & Shirakawa-go
  {
    name: 'Fukuoka',
    region: 'FUK · Japan',
    coord: [33.5859, 130.451],
    month: 'Jul',
    transport: 'train',
    color: '#fbbf24',
    dur: 1.8,
    via: 'Kyushu Shinkansen',
  },
  {
    name: 'Kagoshima',
    region: 'Japan',
    coord: [31.5966, 130.5571],
    month: 'Jul',
    transport: 'ferry',
    color: '#38bdf8',
    dur: 1.8,
    via: 'Toppy jetfoil ferry',
  },
  {
    name: 'Yakushima',
    region: 'Japan',
    coord: [30.415, 130.6596],
    month: 'Jul',
    transport: 'walk',
    color: '#a3e635',
    dur: 1.5,
    via: 'Moss cedar forest trail',
  },
  {
    name: 'Shiratani',
    region: 'Yakushima',
    coord: [30.3806, 130.5762],
    month: 'Jul',
    transport: 'flight',
    color: '#e879f9',
    dur: 1.9,
    via: 'KUM → ITM (Osaka)',
    local: true,
  },
  {
    name: 'Osaka',
    region: 'ITM · Japan',
    coord: [34.7855, 135.4382],
    month: 'Jul',
    transport: 'train',
    color: '#fbbf24',
    dur: 1.8,
    via: 'Thunderbird Express',
  },
  {
    name: 'Kanazawa',
    region: 'Japan',
    coord: [36.5781, 136.6478],
    month: 'Jul',
    transport: 'walk',
    color: '#a3e635',
    dur: 1.3,
    via: 'Kenroku-en garden walk',
  },
  {
    name: 'Kenroku-en',
    region: 'Kanazawa',
    coord: [36.5621, 136.6626],
    month: 'Jul',
    transport: 'bus',
    color: '#fb923c',
    dur: 1.7,
    via: 'Nohi highway bus',
    local: true,
  },
  {
    name: 'Shirakawa-go',
    region: 'Gifu · Japan',
    coord: [36.2578, 136.9061],
    month: 'Jul',
    transport: 'bus',
    color: '#fb923c',
    dur: 1.6,
    via: 'Alpine bus to Takayama',
  },
  {
    name: 'Takayama',
    region: 'Japan',
    coord: [36.1461, 137.2522],
    month: 'Jul',
    transport: 'train',
    color: '#fbbf24',
    dur: 1.7,
    via: 'JR Hida Limited Express',
  },
  {
    name: 'Nagoya',
    region: 'NGO · Japan',
    coord: [34.8584, 136.8054],
    month: 'Aug',
    transport: 'flight',
    color: '#22d3ee',
    dur: 1.8,
    via: 'NGO → PUS',
  },

  // South Korea (underrated!) — Gyeongju, Jeju & Udo Island
  {
    name: 'Busan',
    region: 'PUS · S. Korea',
    coord: [35.1796, 128.9382],
    month: 'Aug',
    transport: 'train',
    color: '#fbbf24',
    dur: 1.6,
    via: 'KTX high-speed rail',
  },
  {
    name: 'Gyeongju',
    region: 'S. Korea',
    coord: [35.8562, 129.2247],
    month: 'Aug',
    transport: 'walk',
    color: '#a3e635',
    dur: 1.4,
    via: 'Royal tombs trail',
  },
  {
    name: 'Bulguksa',
    region: 'Gyeongju',
    coord: [35.7901, 129.3321],
    month: 'Aug',
    transport: 'train',
    color: '#fbbf24',
    dur: 1.5,
    via: 'KTX back to Busan',
    local: true,
  },
  {
    name: 'Busan',
    region: 'PUS · S. Korea',
    coord: [35.1796, 128.9382],
    month: 'Aug',
    transport: 'flight',
    color: '#e879f9',
    dur: 1.7,
    via: 'PUS → CJU',
  },
  {
    name: 'Jeju Island',
    region: 'CJU · S. Korea',
    coord: [33.5113, 126.493],
    month: 'Aug',
    transport: 'ferry',
    color: '#38bdf8',
    dur: 1.6,
    via: 'Seongsan → Udo ferry',
  },
  {
    name: 'Udo Island',
    region: 'Jeju · S. Korea',
    coord: [33.5046, 126.9537],
    month: 'Aug',
    transport: 'bike',
    color: '#facc15',
    dur: 1.5,
    via: 'Volcanic coast cycle',
  },
  {
    name: 'Hagosudong',
    region: 'Udo Island',
    coord: [33.5143, 126.9585],
    month: 'Aug',
    transport: 'flight',
    color: '#22d3ee',
    dur: 1.7,
    via: 'CJU → ICN (Seoul)',
    local: true,
  },

  // Trans-Pacific → Americas (Vancouver Island & Atacama Desert, Chile)
  {
    name: 'Seoul',
    region: 'ICN · S. Korea',
    coord: [37.4602, 126.4407],
    month: 'Sep',
    transport: 'flight',
    color: '#e879f9',
    dur: 2.5,
    via: 'ICN → YVR trans-Pacific',
  },
  {
    name: 'Vancouver',
    region: 'YVR · Canada',
    coord: [49.1947, -123.1792],
    month: 'Sep',
    transport: 'ferry',
    color: '#38bdf8',
    dur: 1.8,
    via: 'BC Ferries crossing',
  },
  {
    name: 'Victoria',
    region: 'Vancouver Isl.',
    coord: [48.4284, -123.3656],
    month: 'Sep',
    transport: 'walk',
    color: '#a3e635',
    dur: 1.3,
    via: 'Inner Harbour walk',
  },
  {
    name: 'Beacon Hill',
    region: 'Victoria',
    coord: [48.4133, -123.3635],
    month: 'Sep',
    transport: 'flight',
    color: '#22d3ee',
    dur: 2.4,
    via: 'YVR → LIM',
    local: true,
  },
  {
    name: 'Lima',
    region: 'LIM · Peru',
    coord: [-12.0219, -77.1143],
    month: 'Oct',
    transport: 'flight',
    color: '#f59e0b',
    dur: 2.1,
    via: 'LIM → CJC',
  },
  {
    name: 'Calama',
    region: 'CJC · Chile',
    coord: [-22.4982, -68.9036],
    month: 'Oct',
    transport: 'bus',
    color: '#fb923c',
    dur: 1.8,
    via: 'Atacama desert bus',
  },
  {
    name: 'San Pedro',
    region: 'Atacama · Chile',
    coord: [-22.9087, -68.1997],
    month: 'Oct',
    transport: 'bike',
    color: '#facc15',
    dur: 1.6,
    via: 'Valle de la Luna ride',
  },
  {
    name: 'Valle de la Luna',
    region: 'Atacama',
    coord: [-22.9162, -68.2886],
    month: 'Oct',
    transport: 'flight',
    color: '#e879f9',
    dur: 2.1,
    via: 'CJC → SCL',
    local: true,
  },
  {
    name: 'Santiago',
    region: 'SCL · Chile',
    coord: [-33.393, -70.7858],
    month: 'Nov',
    transport: 'flight',
    color: '#22d3ee',
    dur: 2.6,
    via: 'SCL → MAD',
  },

  // North Africa (Chefchaouen), Europe (Kotor), Caucasus (Tbilisi), Central Asia (Samarkand) & home
  {
    name: 'Madrid',
    region: 'MAD · Spain',
    coord: [40.4983, -3.5676],
    month: 'Nov',
    transport: 'flight',
    color: '#f59e0b',
    dur: 1.8,
    via: 'MAD → TNG',
  },
  {
    name: 'Tangier',
    region: 'TNG · Morocco',
    coord: [35.7269, -5.9169],
    month: 'Nov',
    transport: 'bus',
    color: '#fb923c',
    dur: 1.8,
    via: 'CTM Rif mountain bus',
  },
  {
    name: 'Chefchaouen',
    region: 'Morocco',
    coord: [35.1688, -5.2636],
    month: 'Nov',
    transport: 'walk',
    color: '#a3e635',
    dur: 1.4,
    via: 'Blue medina steps',
  },
  {
    name: 'Spanish Mosque',
    region: 'Chefchaouen',
    coord: [35.1712, -5.2528],
    month: 'Nov',
    transport: 'ferry',
    color: '#38bdf8',
    dur: 1.8,
    via: 'Strait of Gibraltar ferry',
    local: true,
  },
  {
    name: 'Málaga',
    region: 'AGP · Spain',
    coord: [36.6749, -4.4991],
    month: 'Nov',
    transport: 'flight',
    color: '#22d3ee',
    dur: 2.0,
    via: 'AGP → DBV',
  },
  {
    name: 'Dubrovnik',
    region: 'DBV · Croatia',
    coord: [42.5614, 18.2682],
    month: 'Dec',
    transport: 'bus',
    color: '#fb923c',
    dur: 1.7,
    via: 'Adriatic coastal bus',
  },
  {
    name: 'Kotor',
    region: 'Montenegro',
    coord: [42.4247, 18.7712],
    month: 'Dec',
    transport: 'walk',
    color: '#a3e635',
    dur: 1.4,
    via: 'Old Town wall climb',
  },
  {
    name: 'San Giovanni',
    region: 'Kotor',
    coord: [42.4237, 18.776],
    month: 'Dec',
    transport: 'flight',
    color: '#e879f9',
    dur: 2.1,
    via: 'DBV → TBS',
    local: true,
  },
  {
    name: 'Tbilisi',
    region: 'TBS · Georgia',
    coord: [41.6934, 44.8015],
    month: 'Dec',
    transport: 'walk',
    color: '#a3e635',
    dur: 1.3,
    via: 'Old Town walk',
  },
  {
    name: 'Sulphur Baths',
    region: 'Tbilisi',
    coord: [41.6878, 44.8113],
    month: 'Dec',
    transport: 'flight',
    color: '#22d3ee',
    dur: 2.0,
    via: 'TBS → SKD',
    local: true,
  },
  {
    name: 'Samarkand',
    region: 'SKD · Uzbekistan',
    coord: [39.6542, 66.9597],
    month: 'Dec',
    transport: 'walk',
    color: '#a3e635',
    dur: 1.4,
    via: 'Registan promenade',
  },
  {
    name: 'Shah-i-Zinda',
    region: 'Samarkand',
    coord: [39.6626, 66.9877],
    month: 'Dec',
    transport: 'flight',
    color: '#f59e0b',
    dur: 2.1,
    via: 'SKD → DXB',
    local: true,
  },
  {
    name: 'Dubai',
    region: 'DXB Airport',
    coord: [25.2532, 55.3657],
    month: 'Dec',
    transport: 'flight',
    color: '#22d3ee',
    dur: 2.0,
    via: 'DXB → IXE direct',
  },
  {
    name: 'Mangaluru',
    region: 'IXE · Karnataka',
    coord: [12.9613, 74.8901],
    month: 'Dec',
    transport: 'car',
    color: '#34d399',
    dur: 2.0,
    via: 'Coastal drive home',
  },
]

const STOP_COUNT = DEMO_STOPS.length
const TRAIL_HISTORY = 7

interface CompiledDemoLeg {
  index: number
  from: DemoStop
  to: DemoStop
  pts: LatLngTuple[]
  cum: Float64Array
  geoLen: number
  km: number
  startT: number
  endT: number
  label: string
}

const DEMO_LEGS: CompiledDemoLeg[] = (() => {
  const out: CompiledDemoLeg[] = []
  let t = 0
  for (let i = 0; i < STOP_COUNT; i++) {
    const from = DEMO_STOPS[i]
    const to = DEMO_STOPS[(i + 1) % STOP_COUNT] // Closed seamless loop back to Jog Falls
    const isFlight = from.transport === 'flight'
    const km = Math.max(1, Math.round(haversineKm(from.coord, to.coord)))
    const pts = isFlight
      ? buildFlightArc(from.coord, to.coord, 64)
      : (() => {
          const steps = km < 160 ? 24 : 36
          return Array.from({ length: steps }, (_, idx) => {
            const f = idx / (steps - 1)
            return [
              from.coord[0] + (to.coord[0] - from.coord[0]) * f,
              from.coord[1] + unwrapDeltaLng(to.coord[1] - from.coord[1]) * f,
            ] as LatLngTuple
          })
        })()
    const cum = buildSafeCumDist(pts)
    const geoLen = cum.length > 0 ? cum[cum.length - 1] : 0
    out.push({
      index: i,
      from,
      to,
      pts,
      cum,
      geoLen,
      km,
      startT: t,
      endT: t + from.dur,
      label: `${from.name} → ${to.name}`,
    })
    t += from.dur
  }
  return out
})()

const CYCLE_SEC = DEMO_LEGS[DEMO_LEGS.length - 1].endT

function findLegIndexAt(rawT: number): number {
  const t = ((rawT % CYCLE_SEC) + CYCLE_SEC) % CYCLE_SEC
  for (let i = 0; i < DEMO_LEGS.length; i++) {
    if (t < DEMO_LEGS[i].endT || (i === DEMO_LEGS.length - 1 && t <= DEMO_LEGS[i].endT)) {
      return i
    }
  }
  return 0
}

/** Eased km accumulation matching `smootherstep` tip progress, splitting `dt` across leg boundaries. */
function accumulateEasedKm(fromT: number, advanceDt: number): number {
  let gained = 0
  let remaining = Math.max(0, advanceDt)
  let cursor = ((fromT % CYCLE_SEC) + CYCLE_SEC) % CYCLE_SEC
  let guard = 0
  while (remaining > 1e-9 && guard++ < STOP_COUNT + 2) {
    const leg = DEMO_LEGS[findLegIndexAt(cursor)]
    const dur = Math.max(0.001, leg.endT - leg.startT)
    const step = Math.min(remaining, Math.max(0, leg.endT - cursor))
    if (step <= 0) break
    const nextCursor = cursor + step
    const p0 = smootherstep((cursor - leg.startT) / dur)
    const p1 = smootherstep((nextCursor - leg.startT) / dur)
    if (p1 > p0) gained += leg.km * (p1 - p0)
    remaining -= step
    cursor = nextCursor >= CYCLE_SEC - 1e-9 ? 0 : nextCursor
  }
  return gained
}

const INITIAL_ELAPSED = 1.9
const INITIAL_LEG_IDX = findLegIndexAt(INITIAL_ELAPSED)
const INITIAL_LEG = DEMO_LEGS[INITIAL_LEG_IDX]
const INITIAL_TOTAL_KM = Math.round(accumulateEasedKm(0, INITIAL_ELAPSED))
const INITIAL_PROGRESS_PCT = clamp((INITIAL_ELAPSED / CYCLE_SEC) * 100, 0, 100)
const INITIAL_STOP_NUM = String(INITIAL_LEG_IDX + 1).padStart(2, '0')
const INITIAL_CAM_LAT = 14.18
const INITIAL_CAM_LNG = 74.72
const INITIAL_CAM_ZOOM = 8.8

type DemoLayerId = 'dark' | 'satellite' | 'ocean'
const DEMO_LAYERS: Array<{ id: DemoLayerId; label: string; source: TileSourceId }> = [
  { id: 'dark', label: 'Dark', source: 'esri-dark-gray' },
  { id: 'satellite', label: 'Satellite', source: 'esri-satellite' },
  { id: 'ocean', label: 'Ocean', source: 'esri-ocean' },
]

const TRANSPORT_LABEL: Record<TransportType, string> = {
  flight: 'Flight',
  train: 'Train',
  car: 'Drive',
  bus: 'Bus',
  motorcycle: 'Ride',
  bike: 'Cycle',
  ferry: 'Ferry',
  walk: 'Walk',
  run: 'Run',
}

function targetZoomForLeg(km: number, width: number, transport: TransportType): number {
  const base =
    km > 4200
      ? 3.5
      : km > 2800
        ? 4.0
        : km > 1800
          ? 4.5
          : km > 1100
            ? 5.0
            : km > 550
              ? 5.7
              : km > 220
                ? 6.6
                : km > 100
                  ? 7.6
                  : km > 45
                    ? 8.6
                    : km > 15
                      ? 10.4
                      : km > 6
                        ? 11.8
                        : km > 2
                          ? 13.0
                          : 14.4
  const widthAdj = width < 380 ? -0.35 : width < 480 ? -0.15 : 0.1
  const modeAdj =
    transport === 'flight'
      ? -0.1
      : transport === 'walk'
        ? 0.2
        : transport === 'bike'
          ? 0.15
          : transport === 'ferry'
            ? 0.2
            : 0.1
  return clamp(base + widthAdj + modeAdj, 2.8, 15.0)
}

interface LabelBox {
  x1: number
  y1: number
  x2: number
  y2: number
}

function boxesOverlap(a: LabelBox, b: LabelBox, pad = 4): boolean {
  return !(a.x2 + pad < b.x1 || a.x1 - pad > b.x2 || a.y2 + pad < b.y1 || a.y1 - pad > b.y2)
}

/** Circular distance of a leg behind `activeIdx` inside the closed loop (0 = active, 1 = just completed, ...). */
function loopAge(idx: number, activeIdx: number): number {
  return (activeIdx - idx + STOP_COUNT) % STOP_COUNT
}

const HERO_POS_KEY = 'travelTimeline_heroDemoPos_v1'

interface SavedHeroPos {
  elapsed: number
  totalKm: number
  lat: number
  lng: number
  zoom: number
  layer: DemoLayerId
}

function loadHeroPos(): SavedHeroPos | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(HERO_POS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SavedHeroPos>
    if (
      typeof parsed.elapsed !== 'number' ||
      !Number.isFinite(parsed.elapsed) ||
      typeof parsed.totalKm !== 'number' ||
      !Number.isFinite(parsed.totalKm) ||
      typeof parsed.lat !== 'number' ||
      !Number.isFinite(parsed.lat) ||
      typeof parsed.lng !== 'number' ||
      !Number.isFinite(parsed.lng) ||
      typeof parsed.zoom !== 'number' ||
      !Number.isFinite(parsed.zoom)
    ) {
      return null
    }
    const validLayer: DemoLayerId =
      parsed.layer === 'satellite' || parsed.layer === 'ocean' ? parsed.layer : 'dark'
    return {
      elapsed: ((parsed.elapsed % CYCLE_SEC) + CYCLE_SEC) % CYCLE_SEC,
      totalKm: Math.max(0, parsed.totalKm),
      lat: clamp(parsed.lat, -80, 80),
      lng: wrapLng(parsed.lng),
      zoom: clamp(parsed.zoom, 2.5, 15.0),
      layer: validLayer,
    }
  } catch {
    return null
  }
}

function saveHeroPos(pos: SavedHeroPos): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(
      HERO_POS_KEY,
      JSON.stringify({
        elapsed: Number(pos.elapsed.toFixed(3)),
        totalKm: Math.round(pos.totalKm),
        lat: Number(clamp(pos.lat, -80, 80).toFixed(4)),
        lng: Number(wrapLng(pos.lng).toFixed(4)),
        zoom: Number(clamp(pos.zoom, 2.5, 15.0).toFixed(3)),
        layer: pos.layer,
      }),
    )
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

export function HeroMapShowcase() {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const distRef = useRef<HTMLSpanElement | null>(null)
  const dateRef = useRef<HTMLSpanElement | null>(null)
  const routeRef = useRef<HTMLSpanElement | null>(null)
  const regionRef = useRef<HTMLSpanElement | null>(null)
  const modePillRef = useRef<HTMLSpanElement | null>(null)
  const progressBarRef = useRef<HTMLDivElement | null>(null)

  const [layer, setLayer] = useState<DemoLayerId>('dark')
  const [playing, setPlaying] = useState(true)
  const [isFallback, setIsFallback] = useState(false)

  const layerRef = useRef<DemoLayerId>(layer)
  layerRef.current = layer
  const playingRef = useRef(playing)
  playingRef.current = playing
  const isFallbackRef = useRef(isFallback)
  isFallbackRef.current = isFallback

  // Start smoothly on leg matching SSR default values so frame 0 has zero hydration flash
  const elapsedRef = useRef(INITIAL_ELAPSED)
  const totalKmRef = useRef(INITIAL_TOTAL_KM)
  const camRef = useRef({ lat: INITIAL_CAM_LAT, lng: INITIAL_CAM_LNG, zoom: INITIAL_CAM_ZOOM })
  const tileCacheRef = useRef<RasterTileCache | null>(null)
  const wakePaintRef = useRef<() => void>(() => {})

  useEffect(() => {
    // Resume from last saved position across reloads
    const saved = loadHeroPos()
    if (saved) {
      elapsedRef.current = saved.elapsed
      totalKmRef.current = saved.totalKm
      camRef.current = { lat: saved.lat, lng: wrapLng(saved.lng), zoom: saved.zoom }
      layerRef.current = saved.layer
      setLayer(saved.layer)
    } else {
      const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      if (prefersReduced) {
        playingRef.current = false
        setPlaying(false)
        elapsedRef.current = 3.4
        totalKmRef.current = accumulateEasedKm(0, 3.4)
      }
    }

    let lastSavedElapsed = saved ? saved.elapsed : Number.NaN
    let lastSavedLayer: DemoLayerId | null = saved ? saved.layer : null

    const persistIfChanged = () => {
      if (
        Number.isFinite(lastSavedElapsed) &&
        Math.abs(elapsedRef.current - lastSavedElapsed) < 1e-4 &&
        layerRef.current === lastSavedLayer
      ) {
        return
      }
      lastSavedElapsed = elapsedRef.current
      lastSavedLayer = layerRef.current
      saveHeroPos({
        elapsed: elapsedRef.current,
        totalKm: totalKmRef.current,
        lat: camRef.current.lat,
        lng: camRef.current.lng,
        zoom: camRef.current.zoom,
        layer: layerRef.current,
      })
    }

    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = 420
    let height = 520
    let dpr = 1
    let rafId = 0
    let lastTs = 0
    let lastSaveTs = 0
    let alive = true
    let inView = true

    const syncSize = () => {
      const rect = wrap.getBoundingClientRect()
      width = Math.max(240, Math.round(rect.width))
      height = Math.max(300, Math.round(rect.height))
      dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
    }
    syncSize()

    const cache = new RasterTileCache(
      () => wakePaintRef.current(),
      (fb) => {
        if (alive) setIsFallback(fb)
      },
    )
    tileCacheRef.current = cache

    // Warm tiles around the initial/restored camera position so reload is immediately crisp
    const initialSource =
      DEMO_LAYERS.find((d) => d.id === layerRef.current)?.source ?? 'esri-dark-gray'
    const restoredLat = camRef.current.lat
    const restoredLng = wrapLng(camRef.current.lng)
    cache.prefetchArea(
      initialSource,
      restoredLat,
      restoredLng,
      Math.min(7.0, Math.max(2.5, camRef.current.zoom)),
      width,
      height,
      dpr,
    )
    if (camRef.current.zoom > 4.0) {
      cache.prefetchArea(initialSource, restoredLat, restoredLng, 2.5, width, height, dpr)
    }

    const onVisibilityOrUnload = () => persistIfChanged()
    window.addEventListener('pagehide', onVisibilityOrUnload)
    window.addEventListener('beforeunload', onVisibilityOrUnload)
    document.addEventListener('visibilitychange', onVisibilityOrUnload)

    const renderFrame = (ts: number) => {
      if (!alive) return
      rafId = 0

      if (!lastTs) lastTs = ts
      const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000))
      lastTs = ts

      const isAnimating = playingRef.current && inView
      if (isAnimating && dt > 0) {
        const prev = elapsedRef.current
        totalKmRef.current += accumulateEasedKm(prev, dt)
        elapsedRef.current = (prev + dt) % CYCLE_SEC
      }

      if (ts - lastSaveTs > 1200) {
        lastSaveTs = ts
        persistIfChanged()
      }

      const rawT = elapsedRef.current
      const activeIdx = findLegIndexAt(rawT)
      const activeLeg = DEMO_LEGS[activeIdx]
      const legProgress = smootherstep(
        (rawT - activeLeg.startT) / Math.max(0.001, activeLeg.endT - activeLeg.startT),
      )

      const sampled = sampleAtProgress(activeLeg.pts, activeLeg.cum, activeLeg.geoLen, legProgress)
      const tip: LatLngTuple = [clamp(sampled.tip[0], -80, 80), wrapLng(sampled.tip[1])]
      const tipAheadRaw = sampleAtProgress(
        activeLeg.pts,
        activeLeg.cum,
        activeLeg.geoLen,
        Math.min(1, legProgress + 0.04),
      ).tip
      const tipAhead: LatLngTuple = [clamp(tipAheadRaw[0], -80, 80), wrapLng(tipAheadRaw[1])]

      const midLat = (activeLeg.from.coord[0] + activeLeg.to.coord[0]) * 0.5
      const midLng = wrapLng(
        activeLeg.from.coord[1] +
          unwrapDeltaLng(activeLeg.to.coord[1] - activeLeg.from.coord[1]) * 0.5,
      )
      const tgtLat = clamp(tip[0] * 0.68 + midLat * 0.32, -80, 80)
      const tgtLng = wrapLng(midLng + unwrapDeltaLng(tip[1] - midLng) * 0.68)
      const tgtZoom = targetZoomForLeg(activeLeg.km, width, activeLeg.from.transport)

      const follow = 1 - Math.exp(-dt * (playingRef.current ? 2.8 : 12))
      camRef.current.lat = clamp(
        camRef.current.lat + (tgtLat - camRef.current.lat) * follow,
        -80,
        80,
      )
      // CRITICAL: always normalize camera longitude back into [-180, 180) so tiles & vector base never vanish after crossing the Pacific!
      camRef.current.lng = wrapLng(
        camRef.current.lng + unwrapDeltaLng(tgtLng - camRef.current.lng) * follow,
      )
      camRef.current.zoom = clamp(
        camRef.current.zoom + (tgtZoom - camRef.current.zoom) * follow,
        2.5,
        15.0,
      )

      const cam = camRef.current
      const scale = TILE_SIZE * 2 ** cam.zoom
      const cx = width * 0.5
      const cy = height * 0.52
      const centerWX = lngToWorldX(cam.lng, scale)
      const centerWY = latToWorldY(cam.lat, scale)

      const project = (pt: LatLngTuple): [number, number] => {
        const lng = cam.lng + unwrapDeltaLng(pt[1] - cam.lng)
        return [
          cx + (lngToWorldX(lng, scale) - centerWX),
          cy + (latToWorldY(pt[0], scale) - centerWY),
        ]
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.globalAlpha = 1
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.clearRect(0, 0, width, height)
      const activeSource =
        DEMO_LAYERS.find((d) => d.id === layerRef.current)?.source ?? 'esri-dark-gray'

      drawVectorBase(ctx, width, height, cam.zoom, scale, cx, cy, centerWX, centerWY)
      if (!cache.isVectorFallback()) {
        drawRasterLayer(
          ctx,
          activeSource,
          cache,
          cam.zoom,
          scale,
          cx,
          cy,
          centerWX,
          centerWY,
          1,
          false,
          dpr,
        )
      }
      ctx.globalAlpha = 1
      ctx.textAlign = 'left'

      const grad = ctx.createRadialGradient(
        cx,
        cy,
        width * 0.14,
        cx,
        cy,
        Math.max(width, height) * 0.78,
      )
      grad.addColorStop(0, 'rgba(6, 10, 18, 0.06)')
      grad.addColorStop(1, 'rgba(4, 6, 12, 0.6)')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, width, height)

      const strokePath = (
        pts: LatLngTuple[],
        count: number,
        color: string,
        lineWidth: number,
        alpha: number,
        dash?: number[],
      ) => {
        if (count < 2) return
        ctx.save()
        ctx.globalAlpha = alpha
        ctx.strokeStyle = color
        ctx.lineWidth = lineWidth
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        if (dash) ctx.setLineDash(dash)
        ctx.beginPath()
        for (let i = 0; i < count; i++) {
          const [px, py] = project(pts[i])
          if (i === 0) ctx.moveTo(px, py)
          else ctx.lineTo(px, py)
        }
        ctx.stroke()
        ctx.restore()
      }

      // Upcoming dashed preview (next 2 legs ahead around the loop)
      for (let ahead = 0; ahead <= 2; ahead++) {
        const leg = DEMO_LEGS[(activeIdx + ahead) % STOP_COUNT]
        strokePath(leg.pts, leg.pts.length, '#94a3b8', 1.25, ahead === 0 ? 0.34 : 0.14, [4, 6])
      }

      // Rolling glowing trail of the last TRAIL_HISTORY completed legs (never abruptly resets!)
      for (let age = TRAIL_HISTORY; age >= 1; age--) {
        const leg = DEMO_LEGS[(activeIdx - age + STOP_COUNT) % STOP_COUNT]
        const fade = 1 - (age - 1 + legProgress * 0.65) / TRAIL_HISTORY
        if (fade <= 0.04) continue
        strokePath(leg.pts, leg.pts.length, leg.from.color, 6.5, 0.16 * fade)
        strokePath(leg.pts, leg.pts.length, leg.from.color, 2.2, 0.82 * fade)
      }

      // Active leg ribbon
      const activePts = activeLeg.pts.slice(0, sampled.lastFullIdx + 1)
      activePts.push(tip)
      strokePath(activePts, activePts.length, activeLeg.from.color, 11, 0.25)
      strokePath(activePts, activePts.length, activeLeg.from.color, 3.2, 0.96)
      strokePath(activePts, activePts.length, '#ffffff', 1.15, 0.9)

      // Pulsing stop beacons across all stops (brighter for recent + active)
      const pulse = 0.5 + 0.5 * Math.sin(ts * 0.0042)
      const destIdx = (activeIdx + 1) % STOP_COUNT
      const pinCoords: Array<[number, number]> = []

      for (let i = 0; i < STOP_COUNT; i++) {
        const stop = DEMO_STOPS[i]
        const [sx, sy] = project(stop.coord)
        pinCoords.push([sx, sy])
        if (sx < -24 || sx > width + 24 || sy < -24 || sy > height + 24) continue

        const age = loopAge(i, activeIdx)
        const isDest = i === destIdx
        const isOrig = i === activeIdx
        const isRecent = age <= TRAIL_HISTORY
        const ringColor = isDest
          ? activeLeg.from.color
          : DEMO_STOPS[(i - 1 + STOP_COUNT) % STOP_COUNT].color

        if (isOrig || isDest) {
          ctx.save()
          ctx.strokeStyle = ringColor
          ctx.globalAlpha = (isDest ? 0.7 : 0.45) * (1 - pulse * 0.4)
          ctx.lineWidth = 1.5
          ctx.beginPath()
          ctx.arc(sx, sy, 5.5 + pulse * 8, 0, Math.PI * 2)
          ctx.stroke()
          ctx.restore()
        }

        ctx.save()
        ctx.globalAlpha = isOrig || isDest ? 1 : isRecent ? 0.85 : 0.45
        ctx.beginPath()
        ctx.fillStyle = '#09090b'
        ctx.arc(sx, sy, isDest ? 5 : 4, 0, Math.PI * 2)
        ctx.fill()
        ctx.beginPath()
        ctx.fillStyle = isDest ? activeLeg.from.color : '#ffffff'
        ctx.arc(sx, sy, isDest ? 2.6 : 2.3, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      // Collision-aware label placement: active origin & destination first, then recent stops
      const labelOrder: number[] = [activeIdx, destIdx]
      for (let age = 1; age < STOP_COUNT; age++) {
        const idx = (activeIdx - age + STOP_COUNT) % STOP_COUNT
        if (idx !== destIdx) labelOrder.push(idx)
      }

      const placedBoxes: LabelBox[] = []
      const placedNames = new Set<string>()
      const safeTop = width < 380 ? 84 : 94
      const safeBottom = width < 380 ? height - 74 : height - 78
      const safeLeft = 8
      const safeRight = width - 8

      ctx.font =
        width < 380
          ? '600 10.5px "Geist Variable", system-ui, sans-serif'
          : '600 11.5px "Geist Variable", system-ui, sans-serif'
      ctx.textBaseline = 'middle'

      for (const i of labelOrder) {
        const stop = DEMO_STOPS[i]
        const [sx, sy] = pinCoords[i]
        if (sx < 8 || sx > width - 8 || sy < safeTop - 10 || sy > safeBottom + 10) continue

        const isPriority = i === activeIdx || i === destIdx
        const age = loopAge(i, activeIdx)
        if (!isPriority && age > TRAIL_HISTORY + 1) continue
        // Hide micro walk/bike sub-stop labels when zoomed out so major places stay readable
        if (!isPriority && stop.local && cam.zoom < 9.5) continue
        if (placedNames.has(stop.name)) continue

        const text = stop.name
        const tw = ctx.measureText(text).width
        const pw = tw + 14
        const ph = 21

        const candidates: Array<[number, number]> = [
          [sx + 10, sy - ph - 6],
          [sx - pw - 10, sy - ph - 6],
          [sx + 10, sy + 6],
          [sx - pw - 10, sy + 6],
          [sx - pw * 0.5, sy - ph - 11],
          [sx - pw * 0.5, sy + 11],
        ]

        let chosen: LabelBox | null = null
        for (const [cx0, cy0] of candidates) {
          const x1 = clamp(cx0, safeLeft, safeRight - pw)
          const y1 = clamp(cy0, safeTop, safeBottom - ph)
          const box: LabelBox = { x1, y1, x2: x1 + pw, y2: y1 + ph }
          if (!placedBoxes.some((b) => boxesOverlap(box, b, 5))) {
            chosen = box
            break
          }
        }
        if (!chosen) continue
        placedBoxes.push(chosen)
        placedNames.add(stop.name)

        const accent =
          i === destIdx ? activeLeg.from.color : DEMO_STOPS[(i - 1 + STOP_COUNT) % STOP_COUNT].color
        const anchorX = clamp(sx, chosen.x1 + 6, chosen.x2 - 6)
        const anchorY = clamp(sy, chosen.y1, chosen.y2)

        ctx.save()
        ctx.strokeStyle = isPriority ? accent : 'rgba(255, 255, 255, 0.3)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(sx, sy)
        ctx.lineTo(anchorX, anchorY)
        ctx.stroke()

        ctx.fillStyle = isPriority ? 'rgba(9, 9, 11, 0.92)' : 'rgba(9, 9, 11, 0.74)'
        ctx.strokeStyle = isPriority ? `${accent}bb` : 'rgba(255, 255, 255, 0.16)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(chosen.x1, chosen.y1, pw, ph, 6)
        ctx.fill()
        ctx.stroke()

        ctx.fillStyle = isPriority ? '#ffffff' : '#e4e4e7'
        ctx.fillText(text, chosen.x1 + 7, chosen.y1 + ph * 0.5 + 0.5)
        ctx.restore()
      }

      // Draw actual Studio vehicle tracker rotated along travel heading (isolated save/restore)
      const [tx, ty] = project(tip)
      const [ax, ay] = project(tipAhead)
      const heading = Math.hypot(ax - tx, ay - ty) > 0.3 ? Math.atan2(ay - ty, ax - tx) : 0
      ctx.save()
      drawTransportTracker(
        ctx,
        activeLeg.from.transport,
        tx,
        ty,
        heading,
        activeLeg.from.color,
        pulse,
      )
      ctx.restore()

      // Live DOM telemetry (60 FPS zero React re-renders)
      const displayKm = Math.round(totalKmRef.current)
      if (distRef.current) distRef.current.textContent = `${displayKm.toLocaleString('en-US')} km`
      if (dateRef.current) {
        const stopNum = String(activeIdx + 1).padStart(2, '0')
        const totalNum = String(STOP_COUNT).padStart(2, '0')
        dateRef.current.textContent = `${activeLeg.from.month} · Stop ${stopNum} / ${totalNum}`
      }
      if (routeRef.current) {
        routeRef.current.textContent = activeLeg.label
      }
      if (modePillRef.current) {
        modePillRef.current.textContent = TRANSPORT_LABEL[activeLeg.from.transport]
        modePillRef.current.style.borderColor = `${activeLeg.from.color}88`
        modePillRef.current.style.color = activeLeg.from.color
      }
      if (regionRef.current) {
        regionRef.current.textContent = isFallbackRef.current
          ? 'Offline vector fallback'
          : `${activeLeg.from.via} · ${activeLeg.to.region}`
      }
      if (progressBarRef.current) {
        const pct = clamp((rawT / CYCLE_SEC) * 100, 0, 100)
        progressBarRef.current.style.width = `${pct.toFixed(1)}%`
      }

      if (alive && inView && playingRef.current) {
        rafId = requestAnimationFrame(renderFrame)
      } else {
        lastTs = 0
      }
    }

    wakePaintRef.current = () => {
      if (!rafId && alive) rafId = requestAnimationFrame(renderFrame)
    }

    const ro = new ResizeObserver(() => {
      syncSize()
      wakePaintRef.current()
    })
    ro.observe(wrap)

    const io =
      'IntersectionObserver' in window
        ? new IntersectionObserver(
            (entries) => {
              const visible = entries.some((e) => e.isIntersecting)
              if (visible === inView) return
              inView = visible
              if (inView) {
                lastTs = 0
                wakePaintRef.current()
              } else {
                lastTs = 0
                if (rafId) {
                  cancelAnimationFrame(rafId)
                  rafId = 0
                }
              }
            },
            { threshold: 0.05 },
          )
        : null
    io?.observe(wrap)

    rafId = requestAnimationFrame(renderFrame)

    return () => {
      alive = false
      persistIfChanged()
      window.removeEventListener('pagehide', onVisibilityOrUnload)
      window.removeEventListener('beforeunload', onVisibilityOrUnload)
      document.removeEventListener('visibilitychange', onVisibilityOrUnload)
      cancelAnimationFrame(rafId)
      io?.disconnect()
      ro.disconnect()
      cache.dispose()
      tileCacheRef.current = null
    }
  }, [])

  const handleReplay = () => {
    elapsedRef.current = 0
    totalKmRef.current = 0
    camRef.current = { lat: 14.228, lng: 74.812, zoom: 14.2 }
    playingRef.current = true
    saveHeroPos({
      elapsed: 0,
      totalKm: 0,
      lat: 14.228,
      lng: 74.812,
      zoom: 14.2,
      layer: layerRef.current,
    })
    setPlaying(true)
    wakePaintRef.current()
  }

  return (
    <div className="relative mx-auto w-full max-w-[390px] sm:max-w-[430px] lg:max-w-[450px]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-2 rounded-[2.2rem] bg-[radial-gradient(circle_at_30%_20%,rgba(34,211,238,0.18),transparent_55%),radial-gradient(circle_at_80%_85%,rgba(232,121,249,0.14),transparent_55%)] blur-2xl sm:-inset-4"
      />

      <div className="relative overflow-hidden rounded-[22px] border border-white/15 bg-[#06090f] shadow-[0_24px_70px_rgba(0,0,0,0.75)] sm:rounded-[26px] sm:shadow-[0_32px_90px_rgba(0,0,0,0.75)]">
        <div
          ref={wrapRef}
          className="relative aspect-[1/1.08] w-full overflow-hidden sm:aspect-[4/5]"
        >
          <canvas
            ref={canvasRef}
            aria-label="Endless 360-degree realistic travel loop across India, Southeast Asia, Japan, South Korea, Canada, Chile, Morocco, Europe, Caucasus, Central Asia, and Dubai"
            className="block h-full w-full"
          />

          <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col items-center bg-gradient-to-b from-black/78 via-black/32 to-transparent px-4 pt-5 pb-9 text-center">
            <span
              ref={distRef}
              style={{ fontFamily: '"Space Grotesk Variable", var(--font-sans)' }}
              className="hud-distance-shadow text-[clamp(2rem,4vw,2.65rem)] leading-none font-bold tracking-tight text-white tabular-nums"
            >
              {INITIAL_TOTAL_KM.toLocaleString('en-US')} km
            </span>
            <span
              ref={dateRef}
              className="hud-text-shadow mt-1.5 font-mono text-[12px] font-medium tracking-[0.08em] text-zinc-200 uppercase"
            >
              {INITIAL_LEG.from.month} · Stop {INITIAL_STOP_NUM} / {STOP_COUNT}
            </span>
          </div>

          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/88 via-black/50 to-transparent px-3.5 pt-9 pb-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    ref={modePillRef}
                    style={{
                      borderColor: `${INITIAL_LEG.from.color}88`,
                      color: INITIAL_LEG.from.color,
                    }}
                    className="shrink-0 rounded border bg-zinc-950/85 px-1.5 py-0.5 font-mono text-[10.5px] leading-none font-semibold tracking-wider uppercase"
                  >
                    {TRANSPORT_LABEL[INITIAL_LEG.from.transport]}
                  </span>
                  <span
                    ref={routeRef}
                    className="truncate text-[13.5px] font-semibold text-zinc-50"
                  >
                    {INITIAL_LEG.label}
                  </span>
                </div>
                <span
                  ref={regionRef}
                  className="mt-1 block truncate font-mono text-[11px] text-zinc-300"
                >
                  {INITIAL_LEG.from.via} · {INITIAL_LEG.to.region}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const next = !playingRef.current
                    playingRef.current = next
                    setPlaying(next)
                    if (next) wakePaintRef.current()
                  }}
                  aria-label={playing ? 'Pause demo animation' : 'Play demo animation'}
                  className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-zinc-950/80 text-zinc-100 backdrop-blur-md transition-colors hover:bg-zinc-800 sm:h-8 sm:w-8"
                >
                  {playing ? (
                    <Pause className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5 translate-x-[0.5px]" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleReplay}
                  aria-label="Replay demo route"
                  className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-zinc-950/80 text-zinc-100 backdrop-blur-md transition-colors hover:bg-zinc-800 sm:h-8 sm:w-8"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-white/15">
              <div
                ref={progressBarRef}
                className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-cyan-400 to-fuchsia-400"
                style={{ width: `${INITIAL_PROGRESS_PCT.toFixed(1)}%` }}
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#080a10] px-3 py-2.5 sm:px-3.5">
          <span className="font-mono text-[11px] tracking-wide text-zinc-400 uppercase sm:text-[11.5px]">
            Live map
          </span>
          <fieldset
            className="m-0 flex items-center gap-1 border-0 p-0"
            aria-label="Demo map layer"
          >
            {DEMO_LAYERS.map((d) => (
              <button
                key={d.id}
                type="button"
                aria-pressed={layer === d.id}
                onClick={() => {
                  setLayer(d.id)
                  layerRef.current = d.id
                  saveHeroPos({
                    elapsed: elapsedRef.current,
                    totalKm: totalKmRef.current,
                    lat: camRef.current.lat,
                    lng: camRef.current.lng,
                    zoom: camRef.current.zoom,
                    layer: d.id,
                  })
                  tileCacheRef.current?.resetFailures()
                  setIsFallback(false)
                  wakePaintRef.current()
                }}
                className={cn(
                  'min-h-[32px] cursor-pointer rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors',
                  layer === d.id
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:bg-zinc-800/80 hover:text-zinc-200',
                )}
              >
                {d.label}
              </button>
            ))}
          </fieldset>
        </div>
      </div>
    </div>
  )
}
