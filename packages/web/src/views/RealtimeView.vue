<script setup lang="ts">
import { ref, watch, onMounted, computed } from 'vue'
import { useRealtimeStore } from '@/stores/realtime'
import { useECharts } from '@/composables/useECharts'
import { useChannels, loadChannels } from '@/composables/useChannels'
import { isDemoMode } from '@/demo/index'
import type { DeviceRealtimeData } from '@cem/shared'
const { channelNames, channelColors, channelRegistry } = useChannels()
const demoMode = isDemoMode()

const store = useRealtimeStore()

// --- Chart refs ---
const powerRef = ref<HTMLElement | null>(null)
const curveRef = ref<HTMLElement | null>(null)
const radarRef = ref<HTMLElement | null>(null)
const sankeyRef = ref<HTMLElement | null>(null)
const pieRef = ref<HTMLElement | null>(null)

const powerChart = useECharts(powerRef)
const curveChart = useECharts(curveRef)
const radarChart = useECharts(radarRef)
const sankeyChart = useECharts(sankeyRef)
const pieChart = useECharts(pieRef)

// --- Gauge builder ---
function gaugeOption(title: string, unit: string, min: number, max: number, colors: [number, string][]) {
  return {
    animationDuration: 1000,
    series: [{
      type: 'gauge', min, max, startAngle: 225, endAngle: -45,
      progress: { show: true, width: 14 },
      axisLine: { lineStyle: { width: 14, color: colors } },
      pointer: { width: 4, length: '65%', itemStyle: { color: '#2C3E50' } },
      axisTick: { distance: -16, length: 4, lineStyle: { color: '#999', width: 1 } },
      splitLine: { distance: -18, length: 8, lineStyle: { color: '#999', width: 1 } },
      axisLabel: { distance: 20, fontSize: 10, color: '#999' },
      title: { offsetCenter: [0, '-20%'], fontSize: 14, fontWeight: 600, color: '#2C3E50' },
      detail: {
        valueAnimation: true, offsetCenter: [0, '45%'],
        fontSize: 24, fontWeight: 700, color: '#2C3E50',
        formatter: (v: number) => v.toFixed(unit === 'Hz' ? 2 : 1) + ' ' + unit,
      },
      data: [{ value: min, name: title }],
    }],
  }
}

// --- Per-channel helpers ---
function getChannelRatedPower(chName: string): number {
  const entry = channelRegistry.value.find(e => e.label === chName)
  return entry?.ratedPower ?? 1000
}

function chLoadPct(power: number, chName: string) {
  const rated = getChannelRatedPower(chName)
  return Math.min(100, +((power / rated) * 100).toFixed(1))
}

function pfType(pf: number) {
  if (pf >= 0.9) return 'success'
  if (pf >= 0.85) return 'warning'
  return 'danger'
}

function chColor(chName: string) {
  const idx = channelNames.value.indexOf(chName)
  return channelColors.value[idx >= 0 ? idx : 0] ?? '#409eff'
}

function powerTrend(chName: string, currentPower: number) {
  const hist = store.powerHistory[chName] || []
  if (hist.length < 2) return { arrow: '-', color: '#909399' }
  const recent = hist.slice(-10)
  const avg = recent.reduce((a, b) => a + b, 0) / recent.length
  const diff = currentPower - avg
  if (diff > 5) return { arrow: '↑', color: '#E74C3C' }
  if (diff < -5) return { arrow: '↓', color: '#2ECC71' }
  return { arrow: '-', color: '#909399' }
}

// --- Device computed ---
function deviceChipTempAvg(dev: DeviceRealtimeData) {
  if (!dev.chipTemps.length) return 0
  return +(dev.chipTemps.reduce((a, b) => a + b, 0) / dev.chipTemps.length).toFixed(1)
}

// --- System info ---
const sysInfo = computed(() => demoMode ? [
  { label: '监测设备', value: store.deviceList.length + ' 台' },
  { label: '监测回路', value: store.allChannels.length + ' 路' },
  { label: '系统状态', value: '运行正常' },
  { label: '平均功率因数', value: store.avgPf.toFixed(3) },
  { label: '最大负载回路', value: `${store.maxChannelPower.name} (${store.maxChannelPower.power.toFixed(0)}W)` },
  { label: '电压质量', value: `${store.voltageStats.avg.toFixed(1)}V (波动 ${store.voltageStats.range.toFixed(1)}V)` },
  { label: '运行时间', value: store.uptime },
] : [
  { label: '数据源模式', value: store.dataSourceMode === 'simulated' ? '模拟数据' : '实时采集' },
  { label: '设备数量', value: store.deviceList.length + ' 台' },
  { label: '更新次数', value: store.updateCount.toLocaleString() },
  { label: '连接状态', value: store.wsConnected ? '已连接' : '已断开' },
  { label: '平均功率因数', value: store.avgPf.toFixed(3) },
  { label: '最大回路', value: `${store.maxChannelPower.name} (${store.maxChannelPower.power.toFixed(0)}W)` },
  { label: '运行时间', value: store.uptime },
])

// --- Init ---
onMounted(async () => {
  await loadChannels()
  const NAMES = channelNames.value
  const COLORS = channelColors.value

  const totalRated = channelRegistry.value.reduce((s, ch) => s + ch.ratedPower, 0)
  const gaugeMax = Math.ceil((totalRated * 0.35) / 1000) * 1000 || 8000
  powerChart.setOption(gaugeOption('系统总功率', 'W', 0, gaugeMax,
    [[0.5, '#06d6a0'], [0.75, '#F1C40F'], [1, '#E74C3C']]))

  curveChart.setOption({
    tooltip: { trigger: 'axis' },
    legend: { data: [...NAMES], top: 0, textStyle: { fontSize: 12 } },
    grid: { left: 50, right: 16, top: 36, bottom: 24 },
    xAxis: { type: 'category', data: [], boundaryGap: false },
    yAxis: { type: 'value', name: '功率 (W)' },
    dataZoom: [{ type: 'inside' }],
    series: NAMES.map((n, i) => ({
      name: n, type: 'line', smooth: true, symbol: 'none',
      lineStyle: { width: 2 }, areaStyle: { opacity: 0.05 },
      itemStyle: { color: COLORS[i] }, data: [],
    })),
  })

  radarChart.setOption({
    tooltip: {},
    radar: {
      indicator: NAMES.map(n => ({ name: n, max: 1 })),
      radius: '65%',
      axisName: { fontSize: 11, color: '#555' },
    },
    series: [{
      type: 'radar', symbol: 'circle', symbolSize: 5,
      lineStyle: { width: 2 },
      areaStyle: { opacity: 0.15 },
      data: [{ value: new Array(NAMES.length).fill(0), name: '功率因数', itemStyle: { color: '#9B59B6' } }],
    }],
  })

  sankeyChart.setOption({
    tooltip: { trigger: 'item' },
    series: [{
      type: 'sankey', layoutIterations: 0, nodeGap: 12,
      emphasis: { focus: 'adjacency' },
      lineStyle: { color: 'gradient', curveness: 0.5 },
      data: [
        { name: '电网', itemStyle: { color: '#2C3E50' } },
        ...NAMES.map((n, i) => ({ name: n, itemStyle: { color: COLORS[i] } })),
      ],
      links: NAMES.map(n => ({ source: '电网', target: n, value: 1 })),
    }],
  })

  pieChart.setOption({
    tooltip: { trigger: 'item', formatter: '{b}: {c} A ({d}%)' },
    legend: { orient: 'vertical', right: 8, top: 'center', textStyle: { fontSize: 11 } },
    series: [{
      type: 'pie', radius: ['35%', '65%'], center: ['40%', '50%'],
      label: { show: false },
      emphasis: { label: { show: true, fontWeight: 'bold' } },
      data: NAMES.map((n, i) => ({ name: n, value: 0, itemStyle: { color: COLORS[i] } })),
    }],
  })
})

// --- Reactive updates ---
watch(() => store.current, (data) => {
  if (!data) return
  const NAMES = channelNames.value
  const COLORS = channelColors.value
  const allCh = data.devices.flatMap(d => d.channels)

  // Total power gauge
  powerChart.setOption({ series: [{ data: [{ value: data.totalPower, name: '系统总功率' }] }] })

  // Power curves
  curveChart.setOption({
    xAxis: { data: [...store.timeHistory] },
    series: NAMES.map(n => ({ name: n, data: [...(store.powerHistory[n] || [])] })),
  })

  // Radar
  radarChart.setOption({
    series: [{ data: [{ value: allCh.map(c => c.pf), name: '功率因数' }] }],
  })

  // Sankey
  sankeyChart.setOption({
    series: [{
      links: allCh.map(c => ({
        source: '电网', target: c.name, value: Math.max(c.power, 0.1),
      })),
    }],
  })

  // Pie
  pieChart.setOption({
    series: [{
      data: allCh.map(c => ({
        name: c.name, value: +c.current.toFixed(3), itemStyle: { color: chColor(c.name) },
      })),
    }],
  })
})
</script>

<template>
  <div class="fade-in">
    <!-- Row 1: System Total Power + System Info -->
    <div class="grid-3-2 mb-20">
      <div class="cem-card">
        <div ref="powerRef" class="chart-container h-280"></div>
      </div>
      <div class="cem-card">
        <div class="card-header">{{ demoMode ? '运行概览' : '系统信息' }}</div>
        <div class="card-body">
          <div class="info-grid">
            <template v-for="item in sysInfo" :key="item.label">
              <span class="info-label">{{ item.label }}</span>
              <span class="info-value">{{ item.value }}</span>
            </template>
          </div>
        </div>
      </div>
    </div>

    <!-- Row 2: Per-Device Panels -->
    <div v-for="dev in store.deviceList" :key="dev.deviceId" class="cem-card mb-20 device-panel">
      <div class="card-header" style="display:flex;align-items:center;gap:12px">
        <span class="dev-indicator"></span>
        <span style="font-weight:700">{{ dev.deviceName }}</span>
        <el-tag type="info" size="small">{{ dev.channels.length }} 通道</el-tag>
        <span style="flex:1"></span>
        <span class="dev-power-badge">{{ dev.totalPower.toFixed(0) }} W</span>
      </div>
      <div class="card-body">
        <!-- Device-level metrics: voltage / frequency / temps -->
        <div class="dev-metrics">
          <div class="dev-metric">
            <div class="dev-metric-label">电压</div>
            <div class="dev-metric-value">{{ dev.voltage.toFixed(1) }} <span class="dev-metric-unit">V</span></div>
            <div class="dev-metric-bar">
              <div class="dev-metric-fill" :style="{
                width: Math.min(100, Math.max(0, ((dev.voltage - 180) / 80) * 100)) + '%',
                backgroundColor: dev.voltage > 253 || dev.voltage < 198 ? '#E74C3C' : '#2ECC71'
              }"></div>
            </div>
          </div>
          <div class="dev-metric">
            <div class="dev-metric-label">频率</div>
            <div class="dev-metric-value">{{ dev.frequency.toFixed(2) }} <span class="dev-metric-unit">Hz</span></div>
            <div class="dev-metric-bar">
              <div class="dev-metric-fill" :style="{
                width: Math.min(100, Math.max(0, ((dev.frequency - 49.5) / 1) * 100)) + '%',
                backgroundColor: '#3498DB'
              }"></div>
            </div>
          </div>
          <div v-for="(temp, ci) in dev.chipTemps" :key="ci" class="dev-metric">
            <div class="dev-metric-label">芯片{{ ci + 1 }}温度</div>
            <div class="dev-metric-value">{{ temp.toFixed(1) }} <span class="dev-metric-unit">°C</span></div>
            <div class="dev-metric-bar">
              <div class="dev-metric-fill" :style="{
                width: Math.min(100, (temp / 80) * 100) + '%',
                backgroundColor: temp > 60 ? '#E74C3C' : temp > 45 ? '#F39C12' : '#2ECC71'
              }"></div>
            </div>
          </div>
          <div class="dev-metric">
            <div class="dev-metric-label">设备功率</div>
            <div class="dev-metric-value">{{ dev.totalPower.toFixed(0) }} <span class="dev-metric-unit">W</span></div>
            <div class="dev-metric-bar">
              <div class="dev-metric-fill" :style="{
                width: Math.min(100, (dev.totalPower / 5000) * 100) + '%',
                backgroundColor: '#9B59B6'
              }"></div>
            </div>
          </div>
        </div>

        <!-- Device channels -->
        <div class="dev-channels">
          <div v-for="ch in dev.channels" :key="ch.name" class="channel-card">
            <div class="ch-name" :style="{ color: chColor(ch.name) }">{{ ch.name }}</div>
            <div class="ch-power">{{ ch.power.toFixed(1) }}<span class="stat-unit"> W</span></div>
            <div class="ch-row">
              <span class="ch-val">电流: {{ ch.current.toFixed(3) }} A</span>
              <span class="ch-trend" :style="{ color: powerTrend(ch.name, ch.power).color }">
                {{ powerTrend(ch.name, ch.power).arrow }}
              </span>
            </div>
            <div class="ch-row" style="margin-top:4px">
              <span class="ch-val">PF: </span>
              <el-tag :type="pfType(ch.pf)" size="small" style="margin-left:4px">{{ ch.pf.toFixed(3) }}</el-tag>
            </div>
            <div class="ch-bar" style="margin-top:8px">
              <el-tooltip :content="`负载 ${chLoadPct(ch.power, ch.name)}%`" placement="top">
                <div class="ch-bar-fill"
                  :style="{ width: chLoadPct(ch.power, ch.name) + '%', backgroundColor: chColor(ch.name) }"></div>
              </el-tooltip>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Row 3: Power Curve + Radar -->
    <div class="grid-3-2 mb-20">
      <div class="cem-card">
        <div class="card-header">各回路实时功率曲线</div>
        <div class="card-body">
          <div ref="curveRef" class="chart-container h-400"></div>
        </div>
      </div>
      <div class="cem-card">
        <div class="card-header">功率因数雷达图</div>
        <div class="card-body">
          <div ref="radarRef" class="chart-container h-400"></div>
        </div>
      </div>
    </div>

    <!-- Row 4: Sankey + Pie -->
    <div class="grid-2 mb-20">
      <div class="cem-card">
        <div class="card-header">能量流向 Sankey 图</div>
        <div class="card-body">
          <div ref="sankeyRef" class="chart-container h-350"></div>
        </div>
      </div>
      <div class="cem-card">
        <div class="card-header">电流分布饼图</div>
        <div class="card-body">
          <div ref="pieRef" class="chart-container h-350"></div>
        </div>
      </div>
    </div>

    <!-- Row 5: Full Channel Table -->
    <div class="cem-card">
      <div class="card-header">各回路实时状态</div>
      <div class="card-body" style="padding:0">
        <el-table :data="store.allChannels" stripe style="width:100%">
          <el-table-column prop="name" label="通道" width="160">
            <template #default="{ row }">
              <span :style="{ color: chColor(row.name), fontWeight: 700 }">{{ row.name }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="current" label="电流 (A)" width="130">
            <template #default="{ row }">{{ row.current.toFixed(3) }}</template>
          </el-table-column>
          <el-table-column prop="power" label="功率 (W)" width="130">
            <template #default="{ row }">
              <span style="font-weight:700">{{ row.power.toFixed(1) }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="pf" label="功率因数" width="120">
            <template #default="{ row }">
              <el-tag :type="pfType(row.pf)" size="small">{{ row.pf.toFixed(3) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="负载率" width="180">
            <template #default="{ row }">
              <el-progress
                :percentage="chLoadPct(row.power, row.name)"
                :color="chColor(row.name)"
                :stroke-width="14"
                :text-inside="true"
              />
            </template>
          </el-table-column>
          <el-table-column label="趋势" width="80" align="center">
            <template #default="{ row }">
              <span :style="{ fontSize: '18px', fontWeight: 700, color: powerTrend(row.name, row.power).color }">
                {{ powerTrend(row.name, row.power).arrow }}
              </span>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </div>
  </div>
</template>

<style scoped>
.device-panel { border-left: 4px solid #2ECC71; }
.dev-indicator { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #2ECC71; box-shadow: 0 0 6px #2ECC71; }
.dev-power-badge { background: linear-gradient(135deg, #2C3E50, #3498DB); color: #fff; padding: 4px 14px; border-radius: 20px; font-weight: 700; font-size: 14px; }

.dev-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 16px; }
.dev-metric { background: var(--cem-bg, #f8f9fa); border-radius: 8px; padding: 12px; }
.dev-metric-label { font-size: 12px; color: #7f8c8d; margin-bottom: 4px; }
.dev-metric-value { font-size: 22px; font-weight: 700; color: #2C3E50; line-height: 1.2; }
.dev-metric-unit { font-size: 13px; font-weight: 400; color: #7f8c8d; }
.dev-metric-bar { height: 4px; background: #e8ecf1; border-radius: 2px; margin-top: 6px; overflow: hidden; }
.dev-metric-fill { height: 100%; border-radius: 2px; transition: width 0.6s ease; }

.dev-channels { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 10px; }
.ch-trend { font-size: 16px; font-weight: 700; margin-left: 6px; }

@media (max-width: 768px) {
  .dev-metrics { grid-template-columns: repeat(2, 1fr); gap: 8px; }
  .dev-channels { grid-template-columns: repeat(2, 1fr); gap: 8px; }
  .dev-metric-value { font-size: 18px; }
  .dev-power-badge { font-size: 12px; padding: 3px 10px; }
}
@media (max-width: 480px) {
  .dev-metrics { grid-template-columns: 1fr; }
  .dev-channels { grid-template-columns: 1fr; }
}
</style>
