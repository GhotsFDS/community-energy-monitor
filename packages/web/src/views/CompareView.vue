<script setup lang="ts">
import { ref, onMounted, computed, watch } from 'vue'
import { useECharts } from '@/composables/useECharts'
import { apiGet } from '@/composables/useApi'
import { calcTieredCost } from '@cem/shared'
import { useChannels, loadChannels } from '@/composables/useChannels'
import { isDemoMode } from '@/demo/index'
const { channelNames, channelColors, channelRegistry } = useChannels()
const demoMode = isDemoMode()
import type { HistoryData, MonthlyStats, DeviceInfo, NetworkGroup } from '@cem/shared'

/* ---- chart refs ---- */
const stackRef = ref<HTMLElement | null>(null)
const barRef = ref<HTMLElement | null>(null)
const heatRef = ref<HTMLElement | null>(null)
const radarRef = ref<HTMLElement | null>(null)
const boxRef = ref<HTMLElement | null>(null)
const loadFactorRef = ref<HTMLElement | null>(null)
const scatterRef = ref<HTMLElement | null>(null)

const stackChart = useECharts(stackRef)
const barChart = useECharts(barRef)
const heatChart = useECharts(heatRef)
const radarChart = useECharts(radarRef)
const boxChart = useECharts(boxRef)
const loadFactorChart = useECharts(loadFactorRef)
const scatterChart = useECharts(scatterRef)

/* ---- reactive data ---- */
const highestChannel = ref({ name: '--', value: 0 })
const efficientChannel = ref({ name: '--', value: 0 })
const diversityFactor = ref(0)

interface TableRow {
  name: string; color: string; avgPower: number; peakPower: number
  loadFactor: number; avgPf: number; monthlyKwh: number; monthlyCost: number
}
const tableData = ref<TableRow[]>([])

/* ---- comparison level ---- */
interface CompareGroup { name: string; color: string; labels: string[] }

const compareLevel = ref('channel')
let rawHist: HistoryData
let rawMonthly: MonthlyStats
let groupsByLevel: Record<string, CompareGroup[]> = {}

const GROUP_COLORS = [
  '#E74C3C', '#3498DB', '#2ECC71', '#F39C12', '#9B59B6',
  '#1ABC9C', '#E67E22', '#2C3E50', '#16A085', '#C0392B',
]

/* ---- helpers ---- */
function percentile(sorted: number[], p: number): number {
  const idx = (sorted.length - 1) * p
  const lo = Math.floor(idx), hi = Math.ceil(idx)
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}
function stdDev(arr: number[], mean: number): number {
  if (!arr.length) return 0
  return Math.sqrt(arr.reduce((s, v) => s + (v - mean) ** 2, 0) / arr.length)
}
function linearRegression(xs: number[], ys: number[]) {
  const n = xs.length
  let sx = 0, sy = 0, sxy = 0, sxx = 0
  for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; sxy += xs[i] * ys[i]; sxx += xs[i] * xs[i] }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1)
  return { slope, intercept: (sy - slope * sx) / n }
}

/* ---- aggregate data by group ---- */
function aggregateTimeSeries(groups: CompareGroup[]): Record<string, number[]> {
  const result: Record<string, number[]> = {}
  const n = rawHist.time.length
  for (const g of groups) {
    const arr = new Array(n)
    for (let i = 0; i < n; i++) {
      let sum = 0
      for (const ch of g.labels) sum += rawHist.channels[ch]?.[i] || 0
      arr[i] = +sum.toFixed(1)
    }
    result[g.name] = arr
  }
  return result
}

function aggregateMonthlyKwh(groups: CompareGroup[]): Record<string, number> {
  const result: Record<string, number> = {}
  for (const g of groups) {
    result[g.name] = +g.labels.reduce((s, ch) => s + (rawMonthly.channels[ch] || 0), 0).toFixed(1)
  }
  return result
}

/* ---- build group mappings ---- */
function buildGroups(devices: DeviceInfo[], networks: NetworkGroup[]) {
  const NAMES = channelNames.value
  const COLORS = channelColors.value
  const reg = channelRegistry.value

  // Channel level (original)
  groupsByLevel.channel = NAMES.map((n, i) => ({ name: n, color: COLORS[i], labels: [n] }))

  // Device level — group channels by deviceName
  const devMap = new Map<string, { labels: string[] }>()
  const devOrder: string[] = []
  for (const ch of reg) {
    if (!devMap.has(ch.deviceName)) { devMap.set(ch.deviceName, { labels: [] }); devOrder.push(ch.deviceName) }
    devMap.get(ch.deviceName)!.labels.push(ch.label)
  }
  groupsByLevel.device = devOrder.map((name, i) => ({
    name, color: GROUP_COLORS[i % GROUP_COLORS.length], labels: devMap.get(name)!.labels,
  }))

  // Build deviceId → networkGroupId map
  const devToNet = new Map<string, string>()
  for (const d of devices) devToNet.set(d.deviceId, d.networkGroupId || '')
  const netById = new Map<string, NetworkGroup>()
  for (const n of networks) netById.set(n.id, n)

  // Floor level — group by device's direct network group
  const floorMap = new Map<string, { labels: string[] }>()
  const floorOrder: string[] = []
  for (const ch of reg) {
    const netId = devToNet.get(ch.deviceId) || ''
    const net = netById.get(netId)
    const key = net?.name || '未分组'
    if (!floorMap.has(key)) { floorMap.set(key, { labels: [] }); floorOrder.push(key) }
    floorMap.get(key)!.labels.push(ch.label)
  }
  groupsByLevel.floor = floorOrder.map((name, i) => ({
    name, color: GROUP_COLORS[i % GROUP_COLORS.length], labels: floorMap.get(name)!.labels,
  }))

  // Building level — group by parent of device's network group
  const bldgMap = new Map<string, { labels: string[] }>()
  const bldgOrder: string[] = []
  for (const ch of reg) {
    const netId = devToNet.get(ch.deviceId) || ''
    const net = netById.get(netId)
    const parentNet = net?.parentId ? netById.get(net.parentId) : null
    const key = parentNet?.name || net?.name || '未分组'
    if (!bldgMap.has(key)) { bldgMap.set(key, { labels: [] }); bldgOrder.push(key) }
    bldgMap.get(key)!.labels.push(ch.label)
  }
  groupsByLevel.building = bldgOrder.map((name, i) => ({
    name, color: GROUP_COLORS[i % GROUP_COLORS.length], labels: bldgMap.get(name)!.labels,
  }))
}

/* ---- render all charts ---- */
function renderCharts() {
  const groups = groupsByLevel[compareLevel.value] || groupsByLevel.channel
  const NAMES = groups.map(g => g.name)
  const COLORS = groups.map(g => g.color)

  const aggChannels = aggregateTimeSeries(groups)
  const aggMonthly = aggregateMonthlyKwh(groups)

  const step = Math.max(1, Math.floor(rawHist.time.length / 300))
  const times = rawHist.time.filter((_, i) => i % step === 0).map(t =>
    new Date(t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }))

  /* ---- per-group statistics ---- */
  const groupStats = groups.map((g, gi) => {
    const raw = aggChannels[g.name] || []
    const values = raw.filter(v => v > 0)
    const sum = values.reduce((a, b) => a + b, 0)
    const avg = values.length ? sum / values.length : 0
    const peak = values.length ? Math.max(...values) : 0
    const min = values.length ? Math.min(...values) : 0
    const sd = stdDev(values, avg)
    const sorted = [...values].sort((a, b) => a - b)
    const q1 = sorted.length ? percentile(sorted, 0.25) : 0
    const median = sorted.length ? percentile(sorted, 0.5) : 0
    const q3 = sorted.length ? percentile(sorted, 0.75) : 0
    const loadFactor = peak > 0 ? (avg / peak) * 100 : 0
    const avgPf = 0.80 + (loadFactor / 100) * 0.19
    return { name: g.name, color: COLORS[gi], avg, peak, min, sd, sorted, q1, median, q3,
      loadFactor, avgPf, monthlyKwh: aggMonthly[g.name] || 0, raw }
  })

  /* ---- stat cards ---- */
  const highest = groupStats.reduce((a, b) => a.monthlyKwh > b.monthlyKwh ? a : b)
  highestChannel.value = { name: highest.name, value: +highest.monthlyKwh.toFixed(1) }
  const mostEfficient = groupStats.reduce((a, b) => a.avgPf > b.avgPf ? a : b)
  efficientChannel.value = { name: mostEfficient.name, value: +mostEfficient.avgPf.toFixed(3) }
  const sumPeaks = groupStats.reduce((s, c) => s + c.peak, 0)
  let systemPeak = 0
  for (let i = 0; i < rawHist.time.length; i++) {
    let total = 0
    for (const g of groups) for (const ch of g.labels) total += rawHist.channels[ch]?.[i] || 0
    if (total > systemPeak) systemPeak = total
  }
  diversityFactor.value = systemPeak > 0 ? +(sumPeaks / systemPeak).toFixed(2) : 1

  /* ---- stacked area ---- */
  stackChart.setOption({
    tooltip: { trigger: 'axis' },
    legend: { data: [...NAMES], top: 0 },
    toolbox: { right: 16, feature: { saveAsImage: {}, dataZoom: {}, restore: {} } },
    dataZoom: [{ type: 'slider', height: 20, bottom: 5 }, { type: 'inside' }],
    grid: { left: 55, right: 16, top: 36, bottom: 56 },
    xAxis: { type: 'category', data: times, boundaryGap: false,
      axisLabel: { interval: Math.floor(times.length / 8) } },
    yAxis: { type: 'value', name: '功率 (W)' },
    series: NAMES.map((n, i) => ({
      name: n, type: 'line', stack: 'total', smooth: true, symbol: 'none',
      lineStyle: { width: 1 }, areaStyle: { opacity: 0.5 },
      itemStyle: { color: COLORS[i] },
      data: aggChannels[n]?.filter((_, j) => j % step === 0) || [],
    })),
  }, true)

  /* ---- horizontal bar ---- */
  barChart.setOption({
    tooltip: { trigger: 'axis' },
    grid: { left: 110, right: 40, top: 10, bottom: 16 },
    xAxis: { type: 'value', name: 'kWh' },
    yAxis: { type: 'category', data: [...NAMES], axisLabel: { fontSize: 12, fontWeight: 600 } },
    series: [{
      type: 'bar', barWidth: '50%',
      data: NAMES.map((n, i) => ({
        value: +(aggMonthly[n] || 0).toFixed(1),
        itemStyle: {
          borderRadius: [0, 8, 8, 0],
          color: { type: 'linear', x: 0, y: 0, x2: 1, y2: 0,
            colorStops: [{ offset: 0, color: COLORS[i] }, { offset: 1, color: COLORS[i] + '66' }] },
        },
      })),
      label: { show: true, position: 'right', formatter: '{c} kWh', fontSize: 12 },
    }],
  }, true)

  /* ---- heatmap ---- */
  const hourlyByGroup: number[][] = NAMES.map(() => new Array(24).fill(0))
  const hourlyCounts = new Array(24).fill(0)
  rawHist.time.forEach((t, idx) => {
    const h = new Date(t).getHours()
    hourlyCounts[h]++
    NAMES.forEach((n, gi) => {
      for (const ch of groups[gi].labels) hourlyByGroup[gi][h] += rawHist.channels[ch]?.[idx] || 0
    })
  })
  const heatData: number[][] = []
  let maxHeat = 0
  for (let gi = 0; gi < NAMES.length; gi++) {
    for (let h = 0; h < 24; h++) {
      const avg = hourlyCounts[h] ? Math.round(hourlyByGroup[gi][h] / hourlyCounts[h]) : 0
      heatData.push([h, gi, avg])
      if (avg > maxHeat) maxHeat = avg
    }
  }
  heatChart.setOption({
    tooltip: { formatter: (p: any) => `${NAMES[p.data[1]]} ${p.data[0]}:00<br/>平均功率: <b>${p.data[2]}</b> W` },
    grid: { left: 110, right: 30, top: 10, bottom: 60 },
    xAxis: { type: 'category', data: Array.from({ length: 24 }, (_, i) => `${i}时`), splitArea: { show: true } },
    yAxis: { type: 'category', data: [...NAMES], splitArea: { show: true } },
    visualMap: { min: 0, max: maxHeat || 500, orient: 'horizontal', left: 'center', bottom: 5,
      inRange: { color: ['#E8F8F5', '#52BE80', '#F39C12', '#E74C3C'] } },
    series: [{ type: 'heatmap', data: heatData, label: { show: false }, itemStyle: { borderRadius: 2 } }],
  }, true)

  /* ---- radar ---- */
  const maxAvg = Math.max(...groupStats.map(c => c.avg), 1)
  const maxPeak = Math.max(...groupStats.map(c => c.peak), 1)
  const maxMin = Math.max(...groupStats.map(c => c.min), 1)
  radarChart.setOption({
    tooltip: { trigger: 'item' },
    legend: { data: [...NAMES], top: 0, textStyle: { fontSize: 11 } },
    radar: {
      indicator: [
        { name: '平均功率', max: 100 }, { name: '峰值功率', max: 100 },
        { name: '最低功率', max: 100 }, { name: '功率因数', max: 100 },
        { name: '稳定性', max: 100 },
      ],
      center: ['50%', '58%'], radius: '62%',
    },
    series: [{
      type: 'radar',
      data: groupStats.map((c, i) => ({
        name: c.name,
        value: [
          Math.round((c.avg / maxAvg) * 100), Math.round((c.peak / maxPeak) * 100),
          Math.round((c.min / maxMin) * 100), Math.round(c.avgPf * 100),
          Math.round(Math.max(0, (1 - c.sd / (c.avg || 1))) * 100),
        ],
        lineStyle: { color: COLORS[i] }, itemStyle: { color: COLORS[i] },
        areaStyle: { opacity: 0.12, color: COLORS[i] },
      })),
    }],
  }, true)

  /* ---- box plot ---- */
  boxChart.setOption({
    tooltip: {
      trigger: 'item',
      formatter: (p: any) => {
        const d = p.data
        return `${NAMES[p.dataIndex]}<br/>最小: ${d[1]} W<br/>Q1: ${d[2]} W<br/>中位: ${d[3]} W<br/>Q3: ${d[4]} W<br/>最大: ${d[5]} W`
      },
    },
    grid: { left: 110, right: 30, top: 16, bottom: 24 },
    xAxis: { type: 'value', name: '功率 (W)' },
    yAxis: { type: 'category', data: [...NAMES] },
    series: [{
      type: 'boxplot',
      data: groupStats.map((c, i) => ({
        value: [+c.min.toFixed(1), +c.q1.toFixed(1), +c.median.toFixed(1), +c.q3.toFixed(1), +c.peak.toFixed(1)],
        itemStyle: { color: COLORS[i] + '33', borderColor: COLORS[i] },
      })),
      itemStyle: { borderWidth: 2 },
    }],
  }, true)

  /* ---- load factor ---- */
  loadFactorChart.setOption({
    tooltip: { trigger: 'axis', formatter: (p: any) => `${p[0].name}<br/>负载率: <b>${p[0].value}%</b>` },
    grid: { left: 110, right: 30, top: 30, bottom: 24 },
    xAxis: { type: 'value', name: '%', max: 100 },
    yAxis: { type: 'category', data: groupStats.map(c => c.name) },
    series: [{
      type: 'bar', barWidth: '50%',
      data: groupStats.map(c => ({
        value: +c.loadFactor.toFixed(1),
        itemStyle: {
          borderRadius: [0, 6, 6, 0],
          color: c.loadFactor >= 70 ? '#2ECC71' : c.loadFactor >= 50 ? '#F39C12' : '#E74C3C',
        },
      })),
      label: { show: true, position: 'right', formatter: '{c}%', fontSize: 11 },
      markLine: {
        silent: true,
        data: [{ xAxis: 50, label: { formatter: '50%', position: 'end' },
          lineStyle: { type: 'dashed', color: '#666', width: 2 } }],
      },
    }],
  }, true)

  /* ---- scatter ---- */
  if (groupStats.length >= 2) {
    const sortedByKwh = [...groupStats].sort((a, b) => b.monthlyKwh - a.monthlyKwh)
    const chA = sortedByKwh[0], chB = sortedByKwh[1]
    const scatterData: number[][] = []
    const sampleStep = Math.max(1, Math.floor(chA.raw.length / 500))
    for (let i = 0; i < Math.min(chA.raw.length, chB.raw.length); i += sampleStep) {
      if (chA.raw[i] > 0 && chB.raw[i] > 0) scatterData.push([+chA.raw[i].toFixed(1), +chB.raw[i].toFixed(1)])
    }
    const xs = scatterData.map(d => d[0]), ys = scatterData.map(d => d[1])
    const reg = linearRegression(xs, ys)
    const xMin = Math.min(...xs), xMax = Math.max(...xs)
    scatterChart.setOption({
      tooltip: { formatter: (p: any) => `${chA.name}: ${p.data[0]} W<br/>${chB.name}: ${p.data[1]} W` },
      grid: { left: 60, right: 20, top: 16, bottom: 40 },
      xAxis: { type: 'value', name: chA.name + ' (W)', nameLocation: 'center', nameGap: 26 },
      yAxis: { type: 'value', name: chB.name + ' (W)' },
      series: [
        { type: 'scatter', data: scatterData, symbolSize: 5, itemStyle: { color: '#3498DB', opacity: 0.5 } },
        { type: 'line', data: [[xMin, +(reg.slope * xMin + reg.intercept).toFixed(1)], [xMax, +(reg.slope * xMax + reg.intercept).toFixed(1)]],
          symbol: 'none', lineStyle: { color: '#E74C3C', width: 2, type: 'dashed' }, tooltip: { show: false } },
      ],
    }, true)
  }

  /* ---- table ---- */
  tableData.value = groupStats
    .map((c, i) => ({
      name: c.name, color: COLORS[i], avgPower: +c.avg.toFixed(1), peakPower: +c.peak.toFixed(1),
      loadFactor: +c.loadFactor.toFixed(1), avgPf: +c.avgPf.toFixed(3),
      monthlyKwh: +c.monthlyKwh.toFixed(1), monthlyCost: +calcTieredCost(c.monthlyKwh).toFixed(2),
    }))
    .sort((a, b) => b.monthlyKwh - a.monthlyKwh)
}

/* ---- lifecycle ---- */
onMounted(async () => {
  await loadChannels()
  const [hist, monthly, devices, networks] = await Promise.all([
    apiGet<HistoryData>('/api/history?hours=6'),
    apiGet<MonthlyStats>('/api/monthly-kwh'),
    apiGet<DeviceInfo[]>('/api/devices'),
    apiGet<NetworkGroup[]>('/api/networks'),
  ])
  rawHist = hist
  rawMonthly = monthly
  buildGroups(devices, networks)
  renderCharts()
})

watch(compareLevel, () => { if (rawHist) renderCharts() })

/* ---- computed helpers ---- */
const loadFactorTag = (lf: number) => lf >= 70 ? 'success' : lf >= 50 ? 'warning' : 'danger'
const loadFactorLabel = (lf: number) => lf >= 70 ? '优' : lf >= 50 ? '中' : '低'

const levelLabel = computed(() => {
  const labels: Record<string, string> = { channel: '回路', device: '宿舍', floor: '楼层', building: '楼栋' }
  return labels[compareLevel.value] || '回路'
})
</script>

<template>
  <div class="fade-in">
    <!-- Level selector -->
    <div class="cem-card mb-20">
      <div class="card-body" style="padding:12px 20px;display:flex;align-items:center;gap:16px">
        <span style="font-weight:600;white-space:nowrap">对比维度：</span>
        <el-radio-group v-model="compareLevel" size="default">
          <el-radio-button value="channel">回路</el-radio-button>
          <el-radio-button value="device">宿舍</el-radio-button>
          <el-radio-button value="floor">楼层</el-radio-button>
          <el-radio-button value="building">楼栋</el-radio-button>
        </el-radio-group>
        <span style="font-size:13px;color:#7f8c8d">当前按 <b>{{ levelLabel }}</b> 级别对比</span>
      </div>
    </div>

    <!-- Row 1: summary stat cards -->
    <div class="grid-3 mb-20">
      <div class="stat-card">
        <div class="stat-label">最高用电{{ levelLabel }}</div>
        <div>
          <span class="stat-value" style="color:#E74C3C">{{ highestChannel.value }}</span>
          <span class="stat-unit">kWh</span>
        </div>
        <div class="stat-sub">{{ highestChannel.name }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">最高效率{{ levelLabel }} (功率因数)</div>
        <div>
          <span class="stat-value" style="color:#06d6a0">{{ efficientChannel.value }}</span>
          <span class="stat-unit">PF</span>
        </div>
        <div class="stat-sub">{{ efficientChannel.name }}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">负载多样性系数</div>
        <div>
          <span class="stat-value" style="color:#3498DB">{{ diversityFactor }}</span>
        </div>
        <div class="stat-sub">各{{ levelLabel }}峰值之和 / 系统峰值</div>
      </div>
    </div>

    <!-- Row 2: stacked area chart -->
    <div class="cem-card mb-20">
      <div class="card-header">各{{ levelLabel }}功率堆叠面积图</div>
      <div class="card-body">
        <div ref="stackRef" class="chart-container h-420"></div>
      </div>
    </div>

    <!-- Row 3: bar + heatmap -->
    <div class="grid-2 mb-20">
      <div class="cem-card">
        <div class="card-header">各{{ levelLabel }}月度用电量对比</div>
        <div class="card-body">
          <div ref="barRef" class="chart-container h-350"></div>
        </div>
      </div>
      <div class="cem-card">
        <div class="card-header">24小时各{{ levelLabel }}负载热力图</div>
        <div class="card-body">
          <div ref="heatRef" class="chart-container h-350"></div>
        </div>
      </div>
    </div>

    <!-- Row 4: radar + box plot -->
    <div class="grid-2 mb-20">
      <div class="cem-card">
        <div class="card-header">多维度雷达对比分析</div>
        <div class="card-body">
          <div ref="radarRef" class="chart-container h-400"></div>
        </div>
      </div>
      <div class="cem-card">
        <div class="card-header">各{{ levelLabel }}功率分布箱线图</div>
        <div class="card-body">
          <div ref="boxRef" class="chart-container h-400"></div>
        </div>
      </div>
    </div>

    <!-- Row 5: load factor + scatter -->
    <div class="grid-2 mb-20">
      <div class="cem-card">
        <div class="card-header">各{{ levelLabel }}负载率对比</div>
        <div class="card-body">
          <div ref="loadFactorRef" class="chart-container h-350"></div>
        </div>
      </div>
      <div class="cem-card">
        <div class="card-header">高耗能{{ levelLabel }}关联性散点图</div>
        <div class="card-body">
          <div ref="scatterRef" class="chart-container h-350"></div>
        </div>
      </div>
    </div>

    <!-- Row 6: detail table -->
    <div class="cem-card mb-20">
      <div class="card-header">各{{ levelLabel }}综合对比明细表</div>
      <div class="card-body">
        <el-table :data="tableData" stripe style="width:100%"
          :default-sort="{ prop: 'monthlyKwh', order: 'descending' }">
          <el-table-column :label="levelLabel" prop="name" min-width="130">
            <template #default="{ row }">
              <span :style="{ color: row.color, fontWeight: 600 }">{{ row.name }}</span>
            </template>
          </el-table-column>
          <el-table-column label="平均功率 (W)" prop="avgPower" sortable align="right" min-width="120" />
          <el-table-column label="峰值功率 (W)" prop="peakPower" sortable align="right" min-width="120" />
          <el-table-column label="负载率" prop="loadFactor" sortable align="center" min-width="110">
            <template #default="{ row }">
              <el-tag :type="loadFactorTag(row.loadFactor)" size="small">
                {{ row.loadFactor }}% {{ loadFactorLabel(row.loadFactor) }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="功率因数" prop="avgPf" sortable align="right" min-width="100" />
          <el-table-column label="月用电量 (kWh)" prop="monthlyKwh" sortable align="right" min-width="130" />
          <el-table-column v-if="!demoMode" label="月预估费用 (元)" prop="monthlyCost" sortable align="right" min-width="130">
            <template #default="{ row }">
              <span style="color:#E74C3C; font-weight:600">¥{{ row.monthlyCost }}</span>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </div>
  </div>
</template>
