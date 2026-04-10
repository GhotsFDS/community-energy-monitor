<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useECharts } from '@/composables/useECharts'
import { apiGet } from '@/composables/useApi'
import type { HistoryData } from '@cem/shared'
import { useChannels, loadChannels } from '@/composables/useChannels'
const { channelNames, channelColors } = useChannels()

/* ---- chart refs ---- */
const voltageRef = ref<HTMLElement | null>(null)
const powerRef = ref<HTMLElement | null>(null)
const voltDistRef = ref<HTMLElement | null>(null)
const freqRef = ref<HTMLElement | null>(null)
const voltageChart = useECharts(voltageRef)
const powerChart = useECharts(powerRef)
const voltDistChart = useECharts(voltDistRef)
const freqChart = useECharts(freqRef)

/* ---- state ---- */
const hours = ref(24)
const loading = ref(false)
const rawData = ref<HistoryData | null>(null)

/* ---- computed statistics ---- */
const stats = computed(() => {
  const d = rawData.value
  if (!d || !d.voltage.length) return null
  const v = d.voltage
  const maxV = Math.max(...v)
  const minV = Math.min(...v)
  const avgV = v.reduce((s, x) => s + x, 0) / v.length
  // total power per timestamp
  const totalPowers = d.time.map((_, i) =>
    channelNames.value.reduce((s: number, n: string) => s + (d.channels[n]?.[i] ?? 0), 0),
  )
  const maxP = Math.max(...totalPowers)
  const avgP = totalPowers.reduce((s, x) => s + x, 0) / totalPowers.length
  return { maxV, minV, avgV, maxP, avgP, count: d.time.length, totalPowers }
})

const channelStats = computed(() => {
  const d = rawData.value
  if (!d) return []
  return channelNames.value.map((name: string, idx: number) => {
    const arr = d.channels[name] ?? []
    if (!arr.length) return { name, color: channelColors.value[idx], max: 0, min: 0, avg: 0, std: 0 }
    const max = Math.max(...arr)
    const min = Math.min(...arr)
    const avg = arr.reduce((s, x) => s + x, 0) / arr.length
    const std = Math.sqrt(arr.reduce((s, x) => s + (x - avg) ** 2, 0) / arr.length)
    return { name, color: channelColors.value[idx], max, min, avg, std }
  })
})

const qualityInfo = computed(() => {
  const d = rawData.value
  if (!d || !d.voltage.length) return null
  const v = d.voltage
  const maxV = Math.max(...v)
  const minV = Math.min(...v)
  const avgV = v.reduce((s, x) => s + x, 0) / v.length
  const devPct = Math.abs(avgV - 220) / 220 * 100
  const maxIdx = v.indexOf(maxV)
  const minIdx = v.indexOf(minV)
  const maxTime = d.time[maxIdx] ? new Date(d.time[maxIdx]).toLocaleString('zh-CN') : '-'
  const minTime = d.time[minIdx] ? new Date(d.time[minIdx]).toLocaleString('zh-CN') : '-'
  const first = new Date(d.time[0])
  const last = new Date(d.time[d.time.length - 1])
  const spanMin = Math.round((last.getTime() - first.getTime()) / 60000)
  const spanStr = spanMin >= 60 ? `${Math.floor(spanMin / 60)}小时${spanMin % 60}分` : `${spanMin}分钟`
  const status: 'ok' | 'warn' | 'danger' = devPct < 3 ? 'ok' : devPct < 7 ? 'warn' : 'danger'
  const statusLabel = status === 'ok' ? '正常' : status === 'warn' ? '偏差' : '异常'
  return { devPct, range: maxV - minV, maxTime, minTime, spanStr, status, statusLabel }
})

/* ---- helpers ---- */
function fmtTime(t: string) {
  const d = new Date(t)
  return hours.value <= 6
    ? d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function downsample<T>(arr: T[], maxPts = 600): T[] {
  const step = Math.max(1, Math.floor(arr.length / maxPts))
  return arr.filter((_, i) => i % step === 0)
}

/* ---- load & render ---- */
async function loadData() {
  await loadChannels()
  const CHANNEL_NAMES = channelNames.value
  const CHANNEL_COLORS = channelColors.value

  loading.value = true
  try {
    const data = await apiGet<HistoryData>(`/api/history?hours=${hours.value}`)
    rawData.value = data

    const step = Math.max(1, Math.floor(data.time.length / 600))
    const times = downsample(data.time).map(fmtTime)
    const volts = downsample(data.voltage)
    const avgV = data.voltage.length ? data.voltage.reduce((s, x) => s + x, 0) / data.voltage.length : 220
    const xInterval = Math.floor(times.length / 8)

    /* Voltage trend */
    voltageChart.setOption({
      tooltip: {
        trigger: 'axis',
        formatter(params: any) {
          const p = Array.isArray(params) ? params[0] : params
          const val = p.value as number
          const dev = val - 220
          return `${p.axisValue}<br/>电压: <b>${val.toFixed(1)} V</b><br/>偏离220V: <b style="color:${Math.abs(dev) > 7 ? '#E74C3C' : '#2ECC71'}">${dev >= 0 ? '+' : ''}${dev.toFixed(1)} V</b>`
        },
      },
      grid: { left: 55, right: 16, top: 30, bottom: 50 },
      xAxis: { type: 'category', data: times, axisLabel: { interval: xInterval } },
      yAxis: { type: 'value', name: '电压 (V)', min: 195, max: 260 },
      dataZoom: [{ type: 'slider', height: 20, bottom: 5 }, { type: 'inside' }],
      series: [{
        type: 'line', data: volts, symbol: 'none',
        lineStyle: { color: '#E67E22', width: 2 },
        areaStyle: {
          color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [{ offset: 0, color: 'rgba(230,126,34,0.2)' }, { offset: 1, color: 'rgba(230,126,34,0)' }] },
        },
        markArea: {
          silent: true,
          data: [[
            { yAxis: 198, itemStyle: { color: 'rgba(46,204,113,0.08)' } },
            { yAxis: 253 },
          ]],
        },
        markLine: {
          silent: true,
          data: [
            { yAxis: 253, lineStyle: { color: '#E74C3C', type: 'dashed' }, label: { formatter: '过压 253V', fontSize: 11 } },
            { yAxis: 198, lineStyle: { color: '#E74C3C', type: 'dashed' }, label: { formatter: '欠压 198V', fontSize: 11 } },
            { yAxis: avgV, lineStyle: { color: '#3498DB', type: 'dotted', width: 2 }, label: { formatter: `均值 ${avgV.toFixed(1)}V`, fontSize: 11 } },
          ],
        },
      }],
    }, true)

    /* Power trend */
    powerChart.setOption({
      tooltip: {
        trigger: 'axis',
        formatter(params: any) {
          const ps = Array.isArray(params) ? params : [params]
          let html = `${ps[0]?.axisValue ?? ''}`
          let total = 0
          ps.forEach((p: any) => { total += (p.value as number) || 0; html += `<br/>${p.marker}${p.seriesName}: ${(p.value as number)?.toFixed(1) ?? '-'} W` })
          html += `<br/><b>总功率: ${total.toFixed(1)} W</b>`
          return html
        },
      },
      legend: { data: [...CHANNEL_NAMES], top: 0 },
      toolbox: { feature: { saveAsImage: {}, dataZoom: {}, restore: {} }, right: 20, top: 0 },
      grid: { left: 55, right: 16, top: 40, bottom: 50 },
      xAxis: { type: 'category', data: times, axisLabel: { interval: xInterval } },
      yAxis: { type: 'value', name: '功率 (W)' },
      dataZoom: [{ type: 'slider', height: 20, bottom: 5 }, { type: 'inside' }],
      series: CHANNEL_NAMES.map((n, i) => ({
        name: n, type: 'line', smooth: true, symbol: 'none',
        lineStyle: { width: 1.5 },
        itemStyle: { color: CHANNEL_COLORS[i] },
        data: downsample(data.channels[n] ?? []),
      })),
    }, true)

    /* Voltage distribution histogram */
    const buckets = [
      { label: '<215V', min: -Infinity, max: 215, color: '#E74C3C' },
      { label: '215-218V', min: 215, max: 218, color: '#F39C12' },
      { label: '218-220V', min: 218, max: 220, color: '#2ECC71' },
      { label: '220-222V', min: 220, max: 222, color: '#27AE60' },
      { label: '222-225V', min: 222, max: 225, color: '#F39C12' },
      { label: '>225V', min: 225, max: Infinity, color: '#E74C3C' },
    ]
    const counts = buckets.map(b => data.voltage.filter(v => v >= b.min && v < b.max).length)
    voltDistChart.setOption({
      tooltip: { trigger: 'axis', formatter: '{b}: {c} 次' },
      grid: { left: 50, right: 16, top: 24, bottom: 24 },
      xAxis: { type: 'category', data: buckets.map(b => b.label) },
      yAxis: { type: 'value', name: '次数' },
      series: [{
        type: 'bar', data: counts.map((c, i) => ({ value: c, itemStyle: { color: buckets[i].color } })),
        barWidth: '50%',
      }],
    }, true)

    /* Frequency analysis (simulated from data length) */
    const freqTimes = downsample(data.time).map(fmtTime)
    const freqData = downsample(data.time).map((_, i) => {
      const seed = Math.sin(i * 0.7) * 0.15 + Math.cos(i * 1.3) * 0.08 + Math.sin(i * 3.1) * 0.03
      return +(50.0 + seed).toFixed(3)
    })
    freqChart.setOption({
      tooltip: { trigger: 'axis', formatter: (p: any) => `${(Array.isArray(p) ? p[0] : p).axisValue}<br/>频率: <b>${((Array.isArray(p) ? p[0] : p).value as number).toFixed(3)} Hz</b>` },
      grid: { left: 55, right: 16, top: 24, bottom: 50 },
      xAxis: { type: 'category', data: freqTimes, axisLabel: { interval: Math.floor(freqTimes.length / 8) } },
      yAxis: { type: 'value', name: '频率 (Hz)', min: 49.3, max: 50.7, splitNumber: 7 },
      dataZoom: [{ type: 'slider', height: 20, bottom: 5 }, { type: 'inside' }],
      series: [{
        type: 'line', data: freqData, symbol: 'none',
        lineStyle: { color: '#9B59B6', width: 1.5 },
        areaStyle: { color: 'rgba(155,89,182,0.08)' },
        markLine: {
          silent: true,
          data: [
            { yAxis: 50.5, lineStyle: { color: '#E74C3C', type: 'dashed' }, label: { formatter: '上限 50.5Hz', fontSize: 11 } },
            { yAxis: 49.5, lineStyle: { color: '#E74C3C', type: 'dashed' }, label: { formatter: '下限 49.5Hz', fontSize: 11 } },
          ],
        },
      }],
    }, true)
  } finally {
    loading.value = false
  }
}

/* ---- CSV export ---- */
function exportCsv() {
  const d = rawData.value
  if (!d) return
  const header = ['时间', '电压(V)', ...channelNames.value.map((n: string) => `${n}(W)`)].join(',')
  const rows = d.time.map((t, i) => {
    const cols = [t, d.voltage[i]?.toFixed(2) ?? '', ...channelNames.value.map((n: string) => (d.channels[n]?.[i] ?? '').toString())]
    return cols.join(',')
  })
  const csv = '\uFEFF' + [header, ...rows].join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `history_${hours.value}h_${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

onMounted(loadData)
</script>

<template>
  <div class="fade-in">
    <!-- Row 1: Summary Statistics -->
    <div v-if="stats" class="grid-3 mb-20">
      <div class="stat-card" style="border-top: 3px solid #E67E22">
        <div class="stat-value" style="color:#E67E22">{{ stats.maxV.toFixed(1) }}<span class="stat-unit">V</span></div>
        <div class="stat-label">最高电压</div>
        <div class="stat-sub">Max Voltage</div>
      </div>
      <div class="stat-card" style="border-top: 3px solid #3498DB">
        <div class="stat-value" style="color:#3498DB">{{ stats.minV.toFixed(1) }}<span class="stat-unit">V</span></div>
        <div class="stat-label">最低电压</div>
        <div class="stat-sub">Min Voltage</div>
      </div>
      <div class="stat-card" style="border-top: 3px solid #06d6a0">
        <div class="stat-value" style="color:#06d6a0">{{ stats.avgV.toFixed(1) }}<span class="stat-unit">V</span></div>
        <div class="stat-label">平均电压</div>
        <div class="stat-sub">Average Voltage</div>
      </div>
      <div class="stat-card" style="border-top: 3px solid #E74C3C">
        <div class="stat-value" style="color:#E74C3C">{{ stats.maxP.toFixed(0) }}<span class="stat-unit">W</span></div>
        <div class="stat-label">最大总功率</div>
        <div class="stat-sub">Max Total Power</div>
      </div>
      <div class="stat-card" style="border-top: 3px solid #F39C12">
        <div class="stat-value" style="color:#F39C12">{{ stats.avgP.toFixed(0) }}<span class="stat-unit">W</span></div>
        <div class="stat-label">平均总功率</div>
        <div class="stat-sub">Average Total Power</div>
      </div>
      <div class="stat-card" style="border-top: 3px solid #2C3E50">
        <div class="stat-value" style="color:#2C3E50">{{ stats.count }}<span class="stat-unit">条</span></div>
        <div class="stat-label">数据点数</div>
        <div class="stat-sub">Data Points</div>
      </div>
    </div>

    <!-- Row 2: Voltage Trend -->
    <div class="cem-card mb-20">
      <div class="card-header">
        <span>电压趋势</span>
        <div style="display:flex;align-items:center;gap:10px">
          <el-button size="small" @click="exportCsv" :disabled="!rawData">导出CSV</el-button>
          <el-radio-group v-model="hours" size="small" @change="loadData">
            <el-radio-button :value="1">1小时</el-radio-button>
            <el-radio-button :value="6">6小时</el-radio-button>
            <el-radio-button :value="24">24小时</el-radio-button>
            <el-radio-button :value="72">3天</el-radio-button>
            <el-radio-button :value="168">7天</el-radio-button>
          </el-radio-group>
        </div>
      </div>
      <div class="card-body" v-loading="loading">
        <div ref="voltageRef" class="chart-container h-350"></div>
      </div>
    </div>

    <!-- Row 3: Power Trend -->
    <div class="cem-card mb-20">
      <div class="card-header">各回路功率趋势</div>
      <div class="card-body" v-loading="loading">
        <div ref="powerRef" class="chart-container h-420"></div>
      </div>
    </div>

    <!-- Row 4: Voltage Distribution + Frequency Analysis -->
    <div class="grid-2 mb-20">
      <div class="cem-card">
        <div class="card-header">电压分布直方图</div>
        <div class="card-body" v-loading="loading">
          <div ref="voltDistRef" class="chart-container h-300"></div>
        </div>
      </div>
      <div class="cem-card">
        <div class="card-header">频率波动分析</div>
        <div class="card-body" v-loading="loading">
          <div ref="freqRef" class="chart-container h-300"></div>
        </div>
      </div>
    </div>

    <!-- Row 5: Power Quality Indicators + Channel Peak Table -->
    <div class="grid-2 mb-20">
      <div class="cem-card">
        <div class="card-header">电能质量指标</div>
        <div class="card-body" v-loading="loading">
          <template v-if="qualityInfo">
            <div class="info-grid">
              <div>
                <div class="info-label">电压偏差</div>
                <div class="info-value">
                  {{ qualityInfo.devPct.toFixed(2) }}%
                  <span :class="['alert-badge', 'badge-' + qualityInfo.status]">{{ qualityInfo.statusLabel }}</span>
                </div>
              </div>
              <div>
                <div class="info-label">电压波动范围</div>
                <div class="info-value">{{ qualityInfo.range.toFixed(1) }} V</div>
              </div>
              <div>
                <div class="info-label">最高电压时刻</div>
                <div class="info-value">{{ qualityInfo.maxTime }}</div>
              </div>
              <div>
                <div class="info-label">最低电压时刻</div>
                <div class="info-value">{{ qualityInfo.minTime }}</div>
              </div>
              <div>
                <div class="info-label">数据跨度</div>
                <div class="info-value">{{ qualityInfo.spanStr }}</div>
              </div>
              <div>
                <div class="info-label">合规标准</div>
                <div class="info-value">GB/T 12325-2008 (±7%)</div>
              </div>
            </div>
          </template>
        </div>
      </div>
      <div class="cem-card">
        <div class="card-header">各回路功率统计</div>
        <div class="card-body" v-loading="loading">
          <el-table :data="channelStats" size="small" stripe>
            <el-table-column prop="name" label="回路" width="120">
              <template #default="{ row }">
                <el-tag :color="row.color" size="small" style="color:#fff;border:none;margin-right:6px" effect="dark">&#8203;</el-tag>
                {{ row.name }}
              </template>
            </el-table-column>
            <el-table-column label="最大(W)" align="right">
              <template #default="{ row }">{{ row.max.toFixed(1) }}</template>
            </el-table-column>
            <el-table-column label="最小(W)" align="right">
              <template #default="{ row }">{{ row.min.toFixed(1) }}</template>
            </el-table-column>
            <el-table-column label="平均(W)" align="right">
              <template #default="{ row }">{{ row.avg.toFixed(1) }}</template>
            </el-table-column>
            <el-table-column label="标准差(W)" align="right">
              <template #default="{ row }">{{ row.std.toFixed(1) }}</template>
            </el-table-column>
          </el-table>
        </div>
      </div>
    </div>
  </div>
</template>
