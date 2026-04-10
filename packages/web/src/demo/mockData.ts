/**
 * Demo mode mock data — university dormitory scenario.
 * Hierarchy: 学校 → 宿舍楼(M1/M2/M3) → 楼层 → 宿舍(设备) → 回路
 * 6 devices, 19 channels, 9 network groups.
 */
import type {
  RealtimePayload, ChannelRegistryEntry, HistoryData, DailyKwh,
  MonthlyStats, AlarmConfig, AlarmRecord, DeviceInfo, DevicePreset,
  NetworkGroup, NetworkGroupStats,
} from '@cem/shared'
import { DEVICE_PRESETS, CHANNEL_COLORS, DEFAULT_ALARM_CONFIG, calcTieredCost } from '@cem/shared'

// ── Device & channel definitions ───────────────────────────────────
interface ChDef { label: string; type: import('@cem/shared').CircuitType; rated: number; base: number; range: number }
interface DevDef { id: string; name: string; mac: string; ip: string; netId: string; location: string; channels: ChDef[] }

const DEVICES: DevDef[] = [
  {
    id: 'esp32-m1-101', name: 'M1-101室', mac: 'A4:CF:12:8B:01:01', ip: '192.168.1.101',
    netId: 'net-m1f1', location: 'M1宿舍楼1层101室',
    channels: [
      { label: 'M1-101照明', type: 'lighting', rated: 500,  base: 100,  range: 30  },
      { label: 'M1-101插座', type: 'socket',   rated: 1000, base: 200,  range: 80  },
      { label: 'M1-101空调', type: 'air_cond', rated: 2500, base: 800,  range: 200 },
    ],
  },
  {
    id: 'esp32-m1-102', name: 'M1-102室', mac: 'A4:CF:12:8B:01:02', ip: '192.168.1.102',
    netId: 'net-m1f1', location: 'M1宿舍楼1层102室',
    channels: [
      { label: 'M1-102照明', type: 'lighting', rated: 500,  base: 90,   range: 25  },
      { label: 'M1-102插座', type: 'socket',   rated: 1000, base: 180,  range: 70  },
      { label: 'M1-102空调', type: 'air_cond', rated: 2500, base: 750,  range: 180 },
    ],
  },
  {
    id: 'esp32-m1-201', name: 'M1-201室', mac: 'A4:CF:12:8B:02:01', ip: '192.168.1.103',
    netId: 'net-m1f2', location: 'M1宿舍楼2层201室',
    channels: [
      { label: 'M1-201照明', type: 'lighting', rated: 500,  base: 110,  range: 30  },
      { label: 'M1-201插座', type: 'socket',   rated: 1000, base: 220,  range: 90  },
      { label: 'M1-201空调', type: 'air_cond', rated: 2500, base: 850,  range: 200 },
    ],
  },
  {
    id: 'esp32-m2-101', name: 'M2-101室', mac: 'A4:CF:12:8B:03:01', ip: '192.168.1.104',
    netId: 'net-m2f1', location: 'M2宿舍楼1层101室',
    channels: [
      { label: 'M2-101照明', type: 'lighting', rated: 500,  base: 95,   range: 28  },
      { label: 'M2-101插座', type: 'socket',   rated: 1000, base: 190,  range: 75  },
      { label: 'M2-101空调', type: 'air_cond', rated: 2500, base: 780,  range: 190 },
    ],
  },
  {
    id: 'esp32-m3-101', name: 'M3-101室', mac: 'A4:CF:12:8B:04:01', ip: '192.168.1.105',
    netId: 'net-m3f1', location: 'M3宿舍楼1层101室',
    channels: [
      { label: 'M3-101照明', type: 'lighting', rated: 500,  base: 105,  range: 30  },
      { label: 'M3-101插座', type: 'socket',   rated: 1000, base: 210,  range: 80  },
      { label: 'M3-101空调', type: 'air_cond', rated: 2500, base: 820,  range: 200 },
    ],
  },
  {
    id: 'esp32-pub', name: '公共配电箱', mac: 'A4:CF:12:8B:5C:88', ip: '192.168.1.110',
    netId: 'net-pub', location: '学校配电中心',
    channels: [
      { label: '路灯',     type: 'lighting',   rated: 2000, base: 350,  range: 80  },
      { label: '监控系统', type: 'server',     rated: 500,  base: 150,  range: 20  },
      { label: '水泵',     type: 'motor',      rated: 3000, base: 500,  range: 150 },
      { label: '充电桩',   type: 'ev_charger', rated: 7000, base: 600,  range: 300 },
    ],
  },
]

const ALL_CHANNELS = DEVICES.flatMap(d => d.channels)

// ── Helpers ────────────────────────────────────────────────────────
function jitter(base: number, range: number): number {
  return +(base + (Math.random() - 0.5) * 2 * range).toFixed(1)
}

// ── Channel registry ───────────────────────────────────────────────
export function mockChannelRegistry(): ChannelRegistryEntry[] {
  let ci = 0
  return DEVICES.flatMap(dev =>
    dev.channels.map((ch, i) => ({
      id: `${dev.id}:${i}`,
      deviceId: dev.id,
      deviceName: dev.name,
      index: i,
      label: ch.label,
      color: CHANNEL_COLORS[ci++ % CHANNEL_COLORS.length],
      circuitType: ch.type,
      ratedPower: ch.rated,
      ctRatio: 100,
      enabled: true,
    }))
  )
}

// ── Realtime payload ───────────────────────────────────────────────
export function mockRealtimePayload(): RealtimePayload {
  const devices = DEVICES.map(dev => {
    const voltage = jitter(220.3, 2.5)
    const frequency = jitter(50.01, 0.04)
    const channels = dev.channels.map(ch => {
      const power = jitter(ch.base, ch.range)
      return { name: ch.label, current: +(power / voltage).toFixed(2), power, pf: +(0.88 + Math.random() * 0.10).toFixed(3) }
    })
    return {
      deviceId: dev.id, deviceName: dev.name, voltage, frequency,
      chipTemps: [+(38 + Math.random() * 5).toFixed(1), +(39 + Math.random() * 4).toFixed(1)],
      channels, totalPower: +channels.reduce((s, c) => s + c.power, 0).toFixed(1),
    }
  })
  return { timestamp: new Date().toISOString(), devices, totalPower: +devices.reduce((s, d) => s + d.totalPower, 0).toFixed(1) }
}

// ── History data ───────────────────────────────────────────────────
export function mockHistoryData(hours: number): HistoryData {
  const points = Math.min(hours * 30, 720)
  const now = Date.now()
  const interval = (hours * 3600000) / points
  const time: string[] = []
  const voltage: number[] = []
  const channels: Record<string, number[]> = {}

  for (const ch of ALL_CHANNELS) channels[ch.label] = []

  for (let i = 0; i < points; i++) {
    const t = now - (points - i) * interval
    time.push(new Date(t).toISOString())
    const hourOfDay = new Date(t).getHours() + new Date(t).getMinutes() / 60
    const vDrift = Math.sin(hourOfDay / 24 * Math.PI * 2) * 2
    voltage.push(+(220 + vDrift + (Math.random() - 0.5) * 1.5).toFixed(1))

    for (const ch of ALL_CHANNELS) {
      let m = 1.0
      // Student dorm usage patterns
      if (ch.type === 'lighting')    m = (hourOfDay >= 18 || hourOfDay < 7) ? 1.5 : 0.3
      else if (ch.type === 'socket') m = (hourOfDay >= 8 && hourOfDay < 12) || (hourOfDay >= 19 && hourOfDay < 23) ? 1.6 : 0.4
      else if (ch.type === 'air_cond') m = (hourOfDay >= 12 && hourOfDay < 16) || (hourOfDay >= 22 || hourOfDay < 6) ? 1.3 : 0.2
      else if (ch.type === 'motor' || ch.type === 'ev_charger') m = (hourOfDay >= 7 && hourOfDay < 22) ? 1.2 : 0.3
      channels[ch.label].push(Math.max(0, jitter(ch.base * m, ch.range * 0.5)))
    }
  }
  return { time, voltage, channels }
}

// ── Daily kWh ──────────────────────────────────────────────────────
export function mockDailyKwh(days: number): DailyKwh[] {
  const result: DailyKwh[] = []
  const now = new Date()
  for (let d = days - 1; d >= 0; d--) {
    const date = new Date(now); date.setDate(date.getDate() - d)
    const wf = (date.getDay() === 0 || date.getDay() === 6) ? 1.3 : 1.0
    const channels: Record<string, number> = {}
    let total = 0
    for (const ch of ALL_CHANNELS) {
      const kwh = +((ch.base / 1000) * (8 + Math.random() * 6) * wf * (0.85 + Math.random() * 0.3)).toFixed(2)
      channels[ch.label] = kwh; total += kwh
    }
    result.push({ date: date.toISOString().slice(0, 10), channels, total: +total.toFixed(2) })
  }
  return result
}

// ── Monthly stats ──────────────────────────────────────────────────
export function mockMonthlyStats(): MonthlyStats {
  const channels: Record<string, number> = {}
  let total = 0
  for (const ch of ALL_CHANNELS) {
    const kwh = +((ch.base / 1000) * (8 + Math.random() * 4) * 30).toFixed(1)
    channels[ch.label] = kwh; total += kwh
  }
  total = +total.toFixed(1)
  return { channels, total, cost: calcTieredCost(total) }
}

// ── Alarm config ───────────────────────────────────────────────────
export function mockAlarmConfig(): AlarmConfig {
  return { ...DEFAULT_ALARM_CONFIG }
}

// ── Device info ────────────────────────────────────────────────────
export function mockDevices(): DeviceInfo[] {
  const now = new Date().toISOString()
  return DEVICES.map((dev, di) => ({
    id: `dev-${String(di + 1).padStart(3, '0')}`,
    deviceId: dev.id, name: dev.name, mac: dev.mac, ip: dev.ip,
    model: 'ATM90E32AS_MAIN' as const, firmware: '2025.3.1', board: 'esp32dev',
    status: 'online' as const, lastSeen: now,
    wifiRssi: -38 - di * 5, freeHeap: 185320 - di * 10000,
    uptime: 864000 + di * 72000, location: dev.location,
    tags: [dev.name],
    networkGroupId: dev.netId,
    channels: dev.channels.map((ch, i) => ({
      index: i, label: ch.label, circuitType: ch.type, ratedPower: ch.rated,
      ctRatio: 100, phase: 'single' as const, enabled: true, location: ch.label,
    })),
    configured: true,
    createdAt: '2025-01-15T08:00:00Z', updatedAt: now,
  }))
}

export function mockDeviceStats() {
  return { total: 6, online: 6, offline: 0, pending: 0, unconfigured: 0, totalChannels: 19 }
}

// ── Networks (9 groups: school → 3 buildings → floors + public) ───
export function mockNetworks(): NetworkGroup[] {
  const now = new Date().toISOString()
  return [
    { id: 'net-school', name: '广州软件学院', parentId: null, level: 'area', description: '广州软件学院宿舍用电监控网络', deviceIds: [], color: '#E74C3C', createdAt: '2025-01-10T08:00:00Z', updatedAt: now },
    { id: 'net-m1', name: 'M1宿舍楼', parentId: 'net-school', level: 'building', description: 'M1宿舍楼', deviceIds: [], color: '#3498DB', createdAt: '2025-01-10T08:00:00Z', updatedAt: now },
    { id: 'net-m2', name: 'M2宿舍楼', parentId: 'net-school', level: 'building', description: 'M2宿舍楼', deviceIds: [], color: '#27AE60', createdAt: '2025-01-10T08:00:00Z', updatedAt: now },
    { id: 'net-m3', name: 'M3宿舍楼', parentId: 'net-school', level: 'building', description: 'M3宿舍楼', deviceIds: [], color: '#8E44AD', createdAt: '2025-01-10T08:00:00Z', updatedAt: now },
    { id: 'net-m1f1', name: 'M1栋1层', parentId: 'net-m1', level: 'floor', description: 'M1宿舍楼1层', deviceIds: ['dev-001', 'dev-002'], color: '#5DADE2', createdAt: '2025-01-10T08:00:00Z', updatedAt: now },
    { id: 'net-m1f2', name: 'M1栋2层', parentId: 'net-m1', level: 'floor', description: 'M1宿舍楼2层', deviceIds: ['dev-003'], color: '#48C9B0', createdAt: '2025-01-10T08:00:00Z', updatedAt: now },
    { id: 'net-m2f1', name: 'M2栋1层', parentId: 'net-m2', level: 'floor', description: 'M2宿舍楼1层', deviceIds: ['dev-004'], color: '#58D68D', createdAt: '2025-01-10T08:00:00Z', updatedAt: now },
    { id: 'net-m3f1', name: 'M3栋1层', parentId: 'net-m3', level: 'floor', description: 'M3宿舍楼1层', deviceIds: ['dev-005'], color: '#AF7AC5', createdAt: '2025-01-10T08:00:00Z', updatedAt: now },
    { id: 'net-pub', name: '公共区域', parentId: 'net-school', level: 'custom', description: '学校公共设施配电', deviceIds: ['dev-006'], color: '#E67E22', createdAt: '2025-01-10T08:00:00Z', updatedAt: now },
  ]
}

export function mockNetworkStats(): NetworkGroupStats[] {
  const m1f1Power = DEVICES[0].channels.reduce((s, c) => s + c.base, 0) + DEVICES[1].channels.reduce((s, c) => s + c.base, 0)
  const m1f2Power = DEVICES[2].channels.reduce((s, c) => s + c.base, 0)
  const m2f1Power = DEVICES[3].channels.reduce((s, c) => s + c.base, 0)
  const m3f1Power = DEVICES[4].channels.reduce((s, c) => s + c.base, 0)
  const pubPower = DEVICES[5].channels.reduce((s, c) => s + c.base, 0)
  return [{
    id: 'net-school', name: '广州软件学院', level: 'area',
    deviceCount: 6, onlineDevices: 6, totalChannels: 19,
    totalPower: m1f1Power + m1f2Power + m2f1Power + m3f1Power + pubPower,
    children: [
      {
        id: 'net-m1', name: 'M1宿舍楼', level: 'building',
        deviceCount: 3, onlineDevices: 3, totalChannels: 9,
        totalPower: m1f1Power + m1f2Power,
        children: [
          { id: 'net-m1f1', name: 'M1栋1层', level: 'floor', deviceCount: 2, onlineDevices: 2, totalChannels: 6, totalPower: m1f1Power, children: [] },
          { id: 'net-m1f2', name: 'M1栋2层', level: 'floor', deviceCount: 1, onlineDevices: 1, totalChannels: 3, totalPower: m1f2Power, children: [] },
        ],
      },
      {
        id: 'net-m2', name: 'M2宿舍楼', level: 'building',
        deviceCount: 1, onlineDevices: 1, totalChannels: 3,
        totalPower: m2f1Power,
        children: [
          { id: 'net-m2f1', name: 'M2栋1层', level: 'floor', deviceCount: 1, onlineDevices: 1, totalChannels: 3, totalPower: m2f1Power, children: [] },
        ],
      },
      {
        id: 'net-m3', name: 'M3宿舍楼', level: 'building',
        deviceCount: 1, onlineDevices: 1, totalChannels: 3,
        totalPower: m3f1Power,
        children: [
          { id: 'net-m3f1', name: 'M3栋1层', level: 'floor', deviceCount: 1, onlineDevices: 1, totalChannels: 3, totalPower: m3f1Power, children: [] },
        ],
      },
      { id: 'net-pub', name: '公共区域', level: 'custom', deviceCount: 1, onlineDevices: 1, totalChannels: 4, totalPower: pubPower, children: [] },
    ],
  }]
}

// ── Topology graph ─────────────────────────────────────────────────
export function mockTopology() {
  const categories = [
    { name: '学校',     itemStyle: { color: '#E74C3C' } },
    { name: '宿舍楼',   itemStyle: { color: '#3498DB' } },
    { name: '楼层',     itemStyle: { color: '#2ECC71' } },
    { name: '监测终端', itemStyle: { color: '#F39C12' } },
    { name: '回路',     itemStyle: { color: '#9B59B6' } },
  ]

  const nodes: { name: string; category: number; symbolSize: number }[] = [
    { name: '广州软件学院', category: 0, symbolSize: 60 },
    { name: 'M1宿舍楼',    category: 1, symbolSize: 45 },
    { name: 'M2宿舍楼',    category: 1, symbolSize: 45 },
    { name: 'M3宿舍楼',    category: 1, symbolSize: 45 },
    { name: '公共区域',     category: 1, symbolSize: 40 },
    { name: 'M1栋1层',     category: 2, symbolSize: 32 },
    { name: 'M1栋2层',     category: 2, symbolSize: 32 },
    { name: 'M2栋1层',     category: 2, symbolSize: 32 },
    { name: 'M3栋1层',     category: 2, symbolSize: 32 },
  ]

  const links: { source: string; target: string }[] = [
    { source: '广州软件学院', target: 'M1宿舍楼' },
    { source: '广州软件学院', target: 'M2宿舍楼' },
    { source: '广州软件学院', target: 'M3宿舍楼' },
    { source: '广州软件学院', target: '公共区域' },
    { source: 'M1宿舍楼', target: 'M1栋1层' },
    { source: 'M1宿舍楼', target: 'M1栋2层' },
    { source: 'M2宿舍楼', target: 'M2栋1层' },
    { source: 'M3宿舍楼', target: 'M3栋1层' },
  ]

  const netNameMap: Record<string, string> = {
    'net-m1f1': 'M1栋1层', 'net-m1f2': 'M1栋2层',
    'net-m2f1': 'M2栋1层', 'net-m3f1': 'M3栋1层',
    'net-pub': '公共区域',
  }

  for (const dev of DEVICES) {
    nodes.push({ name: dev.name, category: 3, symbolSize: 22 })
    links.push({ source: netNameMap[dev.netId], target: dev.name })
    for (const ch of dev.channels) {
      nodes.push({ name: ch.label, category: 4, symbolSize: 12 })
      links.push({ source: dev.name, target: ch.label })
    }
  }

  return { nodes, links, categories }
}

// ── Alarm history ──────────────────────────────────────────────────
export function mockAlarmHistory(): AlarmRecord[] {
  const now = Date.now()
  return [
    { time: new Date(now - 5 * 3600000).toISOString(), type: '功率因数低', level: '提示' as const, detail: 'M2-101空调功率因数 0.74，建议检查空调负载' },
    { time: new Date(now - 26 * 3600000).toISOString(), type: '电压偏高', level: '提示' as const, detail: 'M1-101室输入电压 224.1V，略高于标准值' },
    { time: new Date(now - 96 * 3600000).toISOString(), type: '过载', level: '警告' as const, detail: '公共区域充电桩功率达到额定值76%' },
  ]
}

// ── API route matcher ──────────────────────────────────────────────
export function matchDemoApi(url: string): unknown | undefined {
  if (url === '/api/channels') return mockChannelRegistry()
  if (url.startsWith('/api/history')) { const m = url.match(/hours=(\d+)/); return mockHistoryData(m ? parseInt(m[1]) : 6) }
  if (url.startsWith('/api/daily-kwh')) { const m = url.match(/days=(\d+)/); return mockDailyKwh(m ? parseInt(m[1]) : 30) }
  if (url === '/api/monthly-kwh') return mockMonthlyStats()
  if (url === '/api/alarm-config') return mockAlarmConfig()
  if (url === '/api/devices') return mockDevices()
  if (url === '/api/devices/stats') return mockDeviceStats()
  if (url === '/api/devices/presets') return DEVICE_PRESETS
  if (url === '/api/networks') return mockNetworks()
  if (url === '/api/networks/stats') return mockNetworkStats()
  if (url === '/api/networks/topology') return mockTopology()
  if (url.match(/\/api\/devices\/[^/]+\/esphome-yaml/)) return { yaml: '# ESPHome config\nesphome:\n  name: community-meter\n' }
  return { status: 'ok', message: '操作成功' }
}
