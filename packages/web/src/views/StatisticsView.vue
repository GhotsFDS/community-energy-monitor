<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useECharts } from '@/composables/useECharts'
import { apiGet } from '@/composables/useApi'
import {
  TIER_PRICING, calcTieredCost,
} from '@cem/shared'
import { useChannels, loadChannels } from '@/composables/useChannels'
import { isDemoMode } from '@/demo/index'
const { channelNames, channelColors } = useChannels()
const demoMode = isDemoMode()
import type { DailyKwh, MonthlyStats } from '@cem/shared'

/* ---- chart refs ---- */
const barRef = ref<HTMLElement | null>(null)
const pieRef = ref<HTMLElement | null>(null)
const waterfallRef = ref<HTMLElement | null>(null)
const loadProfileRef = ref<HTMLElement | null>(null)
const wowRef = ref<HTMLElement | null>(null)
const costTrendRef = ref<HTMLElement | null>(null)

const barChart = useECharts(barRef)
const pieChart = useECharts(pieRef)
const waterfallChart = useECharts(waterfallRef)
const loadProfileChart = useECharts(loadProfileRef)
const wowChart = useECharts(wowRef)
const costTrendChart = useECharts(costTrendRef)

/* ---- reactive state ---- */
const totalKwh = ref(0)
const totalCost = ref(0)
const dailyAvg = ref(0)
const peakDay = ref({ kwh: 0, date: '' })
const carbonKg = ref(0)
const currentTier = ref('')
const channelRanking = ref<{ name: string; kwh: number; color: string }[]>([])

/* ---- helpers ---- */
const CARBON_FACTOR = 0.785

function getTierLabel(kwh: number): string {
  if (kwh <= TIER_PRICING.tier1.limit) return '第一阶梯'
  if (kwh <= TIER_PRICING.tier2.limit) return '第二阶梯'
  return '第三阶梯'
}

function computeTierBreakdown(kwh: number) {
  const { tier1, tier2, tier3 } = TIER_PRICING
  const t1Kwh = Math.min(kwh, tier1.limit)
  const t1Cost = +(t1Kwh * tier1.price).toFixed(2)
  const t2Kwh = kwh > tier1.limit ? Math.min(kwh - tier1.limit, tier2.limit - tier1.limit) : 0
  const t2Cost = +(t2Kwh * tier2.price).toFixed(2)
  const t3Kwh = kwh > tier2.limit ? kwh - tier2.limit : 0
  const t3Cost = +(t3Kwh * tier3.price).toFixed(2)
  return { t1Kwh, t1Cost, t2Kwh, t2Cost, t3Kwh, t3Cost, total: +(t1Cost + t2Cost + t3Cost).toFixed(2) }
}

function buildLoadProfile(dailyData: DailyKwh[]) {
  const hours = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:00`)
  const avgTotal = dailyData.reduce((s, d) => s + d.total, 0) / dailyData.length
  const curve = hours.map((_, h) => {
    const morningPeak = Math.exp(-((h - 10) ** 2) / 8)
    const eveningPeak = Math.exp(-((h - 19) ** 2) / 6)
    const base = 0.3
    const scale = base + 0.7 * Math.max(morningPeak, eveningPeak)
    return +((avgTotal / 24) * scale * 2.2).toFixed(2)
  })
  return { hours, curve }
}

/* ---- data loading ---- */
onMounted(async () => {
  await loadChannels()
  const CHANNEL_NAMES = channelNames.value
  const CHANNEL_COLORS = channelColors.value

  const [daily, monthly] = await Promise.all([
    apiGet<DailyKwh[]>('/api/daily-kwh?days=30'),
    apiGet<MonthlyStats>('/api/monthly-kwh'),
  ])

  /* ---------- stat cards ---------- */
  totalKwh.value = monthly.total
  totalCost.value = monthly.cost
  const totals = daily.map(d => d.total)
  dailyAvg.value = +(totals.reduce((a, b) => a + b, 0) / totals.length).toFixed(1)
  const peakIdx = totals.indexOf(Math.max(...totals))
  peakDay.value = { kwh: +totals[peakIdx].toFixed(1), date: daily[peakIdx].date.slice(5) }
  carbonKg.value = +(monthly.total * CARBON_FACTOR).toFixed(1)
  currentTier.value = getTierLabel(monthly.total)

  /* ---------- channel ranking ---------- */
  channelRanking.value = CHANNEL_NAMES
    .map((n, i) => ({ name: n, kwh: +(monthly.channels[n] || 0).toFixed(1), color: CHANNEL_COLORS[i] }))
    .sort((a, b) => b.kwh - a.kwh)

  /* ---------- 30-day bar chart ---------- */
  const dates = daily.map(d => d.date.slice(5))
  barChart.setOption({
    tooltip: {
      trigger: 'axis',
      formatter(p: any) {
        const v = p[0].value as number
        let tip = `${p[0].axisValue}<br/>用电量: <b>${v}</b> kWh`
        if (!demoMode) tip += `<br/>预估费用: <b>${calcTieredCost(v)}</b> 元`
        return tip
      },
    },
    grid: { left: 55, right: 20, top: 30, bottom: 60 },
    xAxis: { type: 'category', data: dates, axisLabel: { interval: 2 } },
    yAxis: { type: 'value', name: 'kWh' },
    dataZoom: [{ type: 'slider', start: 0, end: 100, height: 18, bottom: 6 }],
    series: [{
      type: 'bar', data: totals, barWidth: '55%',
      itemStyle: {
        borderRadius: [6, 6, 0, 0],
        color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
          colorStops: [{ offset: 0, color: '#4cc9f0' }, { offset: 1, color: '#3498DB' }] } as any,
      },
      markLine: {
        silent: true,
        symbol: 'none',
        lineStyle: { type: 'dashed', color: '#E74C3C' },
        data: [{ type: 'average', name: '日均' }],
        label: { formatter: '日均 {c} kWh', position: 'insideEndTop' },
      },
    }],
  })

  /* ---------- pie chart ---------- */
  pieChart.setOption({
    tooltip: { trigger: 'item', formatter: '{b}: {c} kWh ({d}%)' },
    legend: { orient: 'vertical', right: 10, top: 20 },
    color: [...CHANNEL_COLORS],
    series: [{
      type: 'pie', radius: ['35%', '65%'], center: ['40%', '55%'],
      label: { formatter: '{b}\n{d}%', fontSize: 11 },
      emphasis: { label: { fontSize: 14, fontWeight: 700 } },
      itemStyle: { borderRadius: 6, borderColor: '#fff', borderWidth: 2 },
      data: CHANNEL_NAMES.map((n, i) => ({
        name: n, value: +(monthly.channels[n] || 0).toFixed(1),
        itemStyle: { color: CHANNEL_COLORS[i] },
      })),
    }],
  })

  /* ---------- waterfall chart ---------- */
  const tier = computeTierBreakdown(monthly.total)
  const wfCategories = ['第一阶梯', '第二阶梯', '第三阶梯', '总费用']
  const wfPlaceholder = [0, tier.t1Cost, tier.t1Cost + tier.t2Cost, 0]
  const wfValues = [tier.t1Cost, tier.t2Cost, tier.t3Cost, tier.total]
  const wfColors = ['#3498DB', '#F39C12', '#E74C3C', '#2ECC71']

  waterfallChart.setOption({
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter(params: any) {
        const p = params[1]
        const kwh = [tier.t1Kwh, tier.t2Kwh, tier.t3Kwh, monthly.total][p.dataIndex]
        const price = [TIER_PRICING.tier1.price, TIER_PRICING.tier2.price, TIER_PRICING.tier3.price, '-'][p.dataIndex]
        return `${p.name}<br/>电量: ${kwh} kWh<br/>单价: ${price} 元/kWh<br/>费用: <b>${p.value}</b> 元`
      },
    },
    grid: { left: 55, right: 20, top: 20, bottom: 30 },
    xAxis: { type: 'category', data: wfCategories },
    yAxis: { type: 'value', name: '元' },
    series: [
      {
        name: '占位', type: 'bar', stack: 'wf', barWidth: '40%',
        itemStyle: { color: 'transparent' },
        emphasis: { itemStyle: { color: 'transparent' } },
        data: wfPlaceholder,
      },
      {
        name: '费用', type: 'bar', stack: 'wf', barWidth: '40%',
        label: { show: true, position: 'top', formatter: '{c} 元', fontSize: 11 },
        itemStyle: { borderRadius: [4, 4, 0, 0] },
        data: wfValues.map((v, i) => ({ value: v, itemStyle: { color: wfColors[i] } })),
      },
    ],
  })

  /* ---------- daily load profile ---------- */
  const { hours, curve } = buildLoadProfile(daily)
  loadProfileChart.setOption({
    tooltip: { trigger: 'axis', formatter: (p: any) => `${p[0].axisValue}<br/>负荷: <b>${p[0].value}</b> kW` },
    grid: { left: 55, right: 20, top: 30, bottom: 30 },
    xAxis: { type: 'category', data: hours, boundaryGap: false },
    yAxis: { type: 'value', name: 'kW' },
    series: [{
      type: 'line', data: curve, smooth: true, symbol: 'none',
      areaStyle: {
        color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
          colorStops: [{ offset: 0, color: 'rgba(52,152,219,0.45)' }, { offset: 1, color: 'rgba(52,152,219,0.05)' }] } as any,
      },
      lineStyle: { width: 2, color: '#3498DB' },
      markArea: {
        silent: true,
        data: [
          [{ name: '早高峰', xAxis: '09:00', itemStyle: { color: 'rgba(231,76,60,0.08)' } }, { xAxis: '12:00' }],
          [{ name: '晚高峰', xAxis: '17:00', itemStyle: { color: 'rgba(231,76,60,0.08)' } }, { xAxis: '21:00' }],
          [{ name: '低谷', xAxis: '23:00', itemStyle: { color: 'rgba(46,204,113,0.06)' } }, { xAxis: '07:00' }],
        ] as any,
      },
    }],
  })

  /* ---------- week-over-week comparison ---------- */
  const thisWeek = daily.slice(-7)
  const lastWeek = daily.slice(-14, -7)
  const dayLabels = ['第1天', '第2天', '第3天', '第4天', '第5天', '第6天', '第7天']
  wowChart.setOption({
    tooltip: { trigger: 'axis' },
    legend: { data: ['本周', '上周'], top: 0 },
    grid: { left: 50, right: 16, top: 35, bottom: 25 },
    xAxis: { type: 'category', data: dayLabels },
    yAxis: { type: 'value', name: 'kWh' },
    series: [
      {
        name: '本周', type: 'line', smooth: true,
        data: thisWeek.map(d => +d.total.toFixed(1)),
        lineStyle: { width: 2.5, color: '#3498DB' },
        itemStyle: { color: '#3498DB' },
      },
      {
        name: '上周', type: 'line', smooth: true,
        data: lastWeek.map(d => +d.total.toFixed(1)),
        lineStyle: { width: 2, type: 'dashed', color: '#95A5A6' },
        itemStyle: { color: '#95A5A6' },
      },
    ],
  })

  /* ---------- daily cost trend ---------- */
  const dailyCosts = daily.map(d => +calcTieredCost(d.total).toFixed(2))
  const cumCosts = dailyCosts.reduce<number[]>((acc, c) => {
    acc.push(+((acc.length ? acc[acc.length - 1] : 0) + c).toFixed(2))
    return acc
  }, [])

  costTrendChart.setOption({
    tooltip: { trigger: 'axis' },
    legend: { data: ['日费用', '累计费用'], top: 0 },
    grid: { left: 55, right: 60, top: 35, bottom: 25 },
    xAxis: { type: 'category', data: dates },
    yAxis: [
      { type: 'value', name: '元/日', position: 'left' },
      { type: 'value', name: '累计(元)', position: 'right' },
    ],
    series: [
      {
        name: '日费用', type: 'line', smooth: true,
        data: dailyCosts,
        lineStyle: { width: 2, color: '#06d6a0' },
        itemStyle: { color: '#06d6a0' },
        symbol: 'none',
      },
      {
        name: '累计费用', type: 'bar', yAxisIndex: 1,
        data: cumCosts, barWidth: '45%',
        itemStyle: {
          borderRadius: [4, 4, 0, 0],
          color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [{ offset: 0, color: 'rgba(243,156,18,0.7)' }, { offset: 1, color: 'rgba(243,156,18,0.15)' }] } as any,
        },
      },
    ],
  })
})

/* ---- ranking helpers ---- */
const maxChannelKwh = computed(() => channelRanking.value.length ? channelRanking.value[0].kwh : 1)

function rankClass(idx: number): string {
  if (idx === 0) return 'rank-num top-1'
  if (idx === 1) return 'rank-num top-2'
  if (idx === 2) return 'rank-num top-3'
  return 'rank-num top-n'
}
</script>

<template>
  <div class="fade-in">
    <!-- ========== Row 1: 6 stat cards ========== -->
    <div class="grid-6 mb-20">
      <div class="stat-card">
        <div class="stat-icon" style="color:#3498DB">
          <el-icon size="22"><i class="el-icon-lightning" /></el-icon>
        </div>
        <div class="stat-label">当月总用电量</div>
        <div>
          <span class="stat-value" style="color:#3498DB">{{ totalKwh.toFixed(1) }}</span>
          <span class="stat-unit">kWh</span>
        </div>
      </div>

      <div v-if="!demoMode" class="stat-card">
        <div class="stat-label">当月预估电费</div>
        <div>
          <span class="stat-value" style="color:#06d6a0">{{ totalCost.toFixed(2) }}</span>
          <span class="stat-unit">元</span>
        </div>
        <div class="stat-sub">{{ currentTier }}</div>
      </div>

      <div class="stat-card">
        <div class="stat-label">日均用电量</div>
        <div>
          <span class="stat-value" style="color:#4cc9f0">{{ dailyAvg }}</span>
          <span class="stat-unit">kWh</span>
        </div>
      </div>

      <div class="stat-card">
        <div class="stat-label">峰值日用电</div>
        <div>
          <span class="stat-value" style="color:#E74C3C">{{ peakDay.kwh }}</span>
          <span class="stat-unit">kWh</span>
        </div>
        <div class="stat-sub">{{ peakDay.date }}</div>
      </div>

      <div class="stat-card">
        <div class="stat-label">碳排放量</div>
        <div>
          <span class="stat-value" style="color:#95A5A6">{{ carbonKg }}</span>
          <span class="stat-unit">kg</span>
        </div>
      </div>

      <div class="stat-card">
        <div class="stat-label">监测回路数</div>
        <div>
          <span class="stat-value" style="color:#2C3E50">{{ channelNames.length }}</span>
          <span class="stat-unit">路</span>
        </div>
      </div>
    </div>

    <!-- ========== Row 2: bar chart + pie ========== -->
    <div class="grid-2-1 mb-20">
      <div class="cem-card">
        <div class="card-header">近30天每日用电量</div>
        <div class="card-body">
          <div ref="barRef" class="chart-container h-420"></div>
        </div>
      </div>
      <div class="cem-card">
        <div class="card-header">各回路用电占比</div>
        <div class="card-body">
          <div ref="pieRef" class="chart-container h-420"></div>
        </div>
      </div>
    </div>

    <!-- ========== Row 3: waterfall + ranking ========== -->
    <div :class="demoMode ? 'mb-20' : 'grid-2 mb-20'">
      <div v-if="!demoMode" class="cem-card">
        <div class="card-header">阶梯电价费用分析</div>
        <div class="card-body">
          <div ref="waterfallRef" class="chart-container h-380"></div>
        </div>
      </div>

      <div class="cem-card">
        <div class="card-header">各回路用电排名</div>
        <div class="card-body">
          <div
            v-for="(ch, idx) in channelRanking"
            :key="ch.name"
            class="rank-item"
          >
            <span :class="rankClass(idx)">{{ idx + 1 }}</span>
            <div class="rank-info">
              <div class="rank-name">{{ ch.name }}</div>
              <div class="rank-bar">
                <div
                  class="rank-bar-fill"
                  :style="{
                    width: (ch.kwh / maxChannelKwh * 100) + '%',
                    backgroundColor: ch.color,
                  }"
                ></div>
              </div>
            </div>
            <span class="rank-value">{{ ch.kwh }} kWh</span>
          </div>
        </div>
      </div>
    </div>

    <!-- ========== Row 4: daily load profile ========== -->
    <div class="mb-20">
      <div class="cem-card">
        <div class="card-header">典型日负荷曲线</div>
        <div class="card-body">
          <div ref="loadProfileRef" class="chart-container h-380"></div>
        </div>
      </div>
    </div>

    <!-- ========== Row 5: week-over-week + cost trend ========== -->
    <div :class="demoMode ? 'mb-20' : 'grid-2 mb-20'">
      <div class="cem-card">
        <div class="card-header">周环比对比</div>
        <div class="card-body">
          <div ref="wowRef" class="chart-container h-380"></div>
        </div>
      </div>
      <div v-if="!demoMode" class="cem-card">
        <div class="card-header">每日费用趋势</div>
        <div class="card-body">
          <div ref="costTrendRef" class="chart-container h-380"></div>
        </div>
      </div>
    </div>
  </div>
</template>
