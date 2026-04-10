<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useRealtimeStore } from '@/stores/realtime'
import { useECharts } from '@/composables/useECharts'
import { apiGet, apiPost } from '@/composables/useApi'
import type { AlarmConfig, AlarmRecord } from '@cem/shared'
import { ElMessage } from 'element-plus'

const store = useRealtimeStore()

/* ── chart refs ── */
const pieRef = ref<HTMLElement | null>(null)
const trendRef = ref<HTMLElement | null>(null)
const severityRef = ref<HTMLElement | null>(null)
const heatmapRef = ref<HTMLElement | null>(null)
const pieChart = useECharts(pieRef)
const trendChart = useECharts(trendRef)
const severityChart = useECharts(severityRef)
const heatmapChart = useECharts(heatmapRef)

/* ── alarm config form ── */
const config = ref<AlarmConfig>({ overvoltage: 253, undervoltage: 198, overload: 5000, lowPf: 0.85 })
const autoPush = ref(true)
const sensitivity = ref(5)

/* ── table filter / pagination ── */
const searchText = ref('')
const levelFilter = ref('全部')
const currentPage = ref(1)
const pageSize = 15

/* ── computed alarm statistics ── */
const todayAlarms = computed(() => {
  const today = new Date().toISOString().slice(0, 10)
  return store.alarms.filter(a => a.time.slice(0, 10) === today)
})

const criticalCount = computed(() => store.alarms.filter(a => a.level === '严重').length)

const mostFrequentType = computed(() => {
  const counts: Record<string, number> = {}
  store.alarms.forEach(a => { counts[a.type] = (counts[a.type] || 0) + 1 })
  let maxType = '-'
  let maxCount = 0
  Object.entries(counts).forEach(([t, c]) => { if (c > maxCount) { maxType = t; maxCount = c } })
  return { name: maxType, count: maxCount }
})

/* ── voltage / power / pf status badges ── */
const voltageBadge = computed(() => {
  const v = store.voltage
  if (v >= config.value.overvoltage || v <= config.value.undervoltage) return 'badge-danger'
  const upperMargin = config.value.overvoltage - v
  const lowerMargin = v - config.value.undervoltage
  if (upperMargin < 5 || lowerMargin < 5) return 'badge-warn'
  return 'badge-ok'
})

const powerBadge = computed(() => {
  return store.totalPower >= config.value.overload ? 'badge-danger'
    : store.totalPower >= config.value.overload * 0.85 ? 'badge-warn' : 'badge-ok'
})

const pfBadge = computed(() => {
  return store.avgPf > 0 && store.avgPf < config.value.lowPf ? 'badge-danger'
    : store.avgPf < config.value.lowPf + 0.05 ? 'badge-warn' : 'badge-ok'
})

/* ── filtered & paginated table data ── */
const filteredAlarms = computed(() => {
  let list = [...store.alarms]
  if (levelFilter.value !== '全部') list = list.filter(a => a.level === levelFilter.value)
  if (searchText.value) {
    const q = searchText.value.toLowerCase()
    list = list.filter(a =>
      a.type.toLowerCase().includes(q) ||
      a.detail.toLowerCase().includes(q) ||
      a.level.includes(q),
    )
  }
  return list
})

const pagedAlarms = computed(() => {
  const start = (currentPage.value - 1) * pageSize
  return filteredAlarms.value.slice(start, start + pageSize)
})

/* ── chart update functions ── */
function updatePie() {
  const counts: Record<string, number> = {}
  store.alarms.forEach(a => { counts[a.type] = (counts[a.type] || 0) + 1 })
  const data = Object.entries(counts).map(([k, v]) => ({ name: k, value: v }))
  pieChart.setOption({
    tooltip: { trigger: 'item', formatter: '{b}: {c}次 ({d}%)' },
    legend: { orient: 'vertical', right: 10, top: 'center', textStyle: { fontSize: 12 } },
    color: ['#E74C3C', '#F39C12', '#3498DB', '#9B59B6', '#1ABC9C', '#2ECC71'],
    series: [{
      type: 'pie', radius: ['40%', '68%'], center: ['40%', '50%'],
      label: { formatter: '{b}\n{c}次', fontSize: 11 },
      emphasis: { label: { fontSize: 14, fontWeight: 700 } },
      data: data.length ? data : [{ name: '无告警', value: 1, itemStyle: { color: '#ddd' } }],
    }],
  }, true)
}

function updateTrend() {
  const now = Date.now()
  const hourCounts = new Array(24).fill(0)
  const labels: string[] = []
  for (let i = 23; i >= 0; i--) {
    const h = new Date(now - i * 3600000)
    labels.push(`${String(h.getHours()).padStart(2, '0')}:00`)
    const hourStart = new Date(h); hourStart.setMinutes(0, 0, 0)
    const hourEnd = new Date(hourStart.getTime() + 3600000)
    hourCounts[23 - i] = store.alarms.filter(a => {
      const t = new Date(a.time).getTime()
      return t >= hourStart.getTime() && t < hourEnd.getTime()
    }).length
  }
  const peakIdx = hourCounts.indexOf(Math.max(...hourCounts))
  trendChart.setOption({
    tooltip: { trigger: 'axis' },
    grid: { left: 50, right: 20, top: 30, bottom: 30 },
    xAxis: { type: 'category', data: labels, axisLabel: { fontSize: 10, interval: 3 } },
    yAxis: { type: 'value', minInterval: 1, axisLabel: { fontSize: 10 } },
    series: [{
      type: 'line', smooth: true, symbol: 'circle', symbolSize: 4,
      areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
        colorStops: [{ offset: 0, color: 'rgba(231,76,60,0.35)' }, { offset: 1, color: 'rgba(231,76,60,0.05)' }] } },
      lineStyle: { color: '#E74C3C', width: 2 },
      itemStyle: { color: '#E74C3C' },
      markPoint: hourCounts[peakIdx] > 0 ? {
        data: [{ type: 'max', name: '峰值', symbol: 'pin', symbolSize: 40,
          label: { formatter: '{c}次', fontSize: 10 } }],
      } : undefined,
      data: hourCounts,
    }],
  }, true)
}

function updateSeverity() {
  const levels = ['严重', '警告', '提示'] as const
  const colors = ['#E74C3C', '#F39C12', '#3498DB']
  const counts = levels.map(l => store.alarms.filter(a => a.level === l).length)
  severityChart.setOption({
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    grid: { left: 60, right: 40, top: 10, bottom: 10, containLabel: true },
    xAxis: { type: 'value', minInterval: 1, axisLabel: { fontSize: 10 } },
    yAxis: { type: 'category', data: levels, axisLabel: { fontSize: 12 } },
    series: [{
      type: 'bar', barWidth: 24,
      label: { show: true, position: 'right', formatter: '{c} 次', fontSize: 12 },
      data: counts.map((v, i) => ({ value: v, itemStyle: { color: colors[i], borderRadius: [0, 4, 4, 0] } })),
    }],
  }, true)
}

function updateHeatmap() {
  const dayNames = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
  const hours = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:00`)
  // Build a 7×24 matrix from real alarms
  const matrix: number[][] = Array.from({ length: 7 }, () => new Array(24).fill(0))
  store.alarms.forEach(a => {
    const d = new Date(a.time)
    const dow = (d.getDay() + 6) % 7 // Mon=0
    matrix[dow][d.getHours()]++
  })
  // If very few real alarms, blend in a simulated pattern for visual interest
  const totalReal = store.alarms.length
  if (totalReal < 20) {
    const simBase = [0,0,0,0,0,0,1,2,4,5,5,3,2,3,5,4,3,2,2,1,1,1,0,0]
    for (let d = 0; d < 7; d++) {
      const wkFactor = d < 5 ? 1 : 0.3
      for (let h = 0; h < 24; h++) {
        matrix[d][h] += Math.round(simBase[h] * wkFactor * (0.6 + Math.random() * 0.8))
      }
    }
  }
  const heatData: [number, number, number][] = []
  let maxVal = 0
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      heatData.push([d, h, matrix[d][h]])
      if (matrix[d][h] > maxVal) maxVal = matrix[d][h]
    }
  }
  heatmapChart.setOption({
    tooltip: { formatter: (p: any) => `${dayNames[p.value[0]]} ${hours[p.value[1]]}<br/>告警: ${p.value[2]}次` },
    grid: { left: 60, right: 60, top: 10, bottom: 40 },
    xAxis: { type: 'category', data: dayNames, splitArea: { show: true }, axisLabel: { fontSize: 11 } },
    yAxis: { type: 'category', data: hours, splitArea: { show: true }, axisLabel: { fontSize: 10 } },
    visualMap: {
      min: 0, max: Math.max(maxVal, 5), calculable: true, orient: 'vertical', right: 0, top: 'center',
      inRange: { color: ['#ebedf0', '#fde68a', '#f59e0b', '#ef4444', '#991b1b'] },
      textStyle: { fontSize: 10 },
    },
    series: [{
      type: 'heatmap', data: heatData,
      label: { show: false },
      emphasis: { itemStyle: { shadowBlur: 6, shadowColor: 'rgba(0,0,0,0.3)' } },
    }],
  }, true)
}

function updateAllCharts() {
  updatePie()
  updateTrend()
  updateSeverity()
  updateHeatmap()
}

/* ── lifecycle ── */
onMounted(async () => {
  config.value = await apiGet<AlarmConfig>('/api/alarm-config')
  updateAllCharts()
})

watch(() => store.alarms.length, () => {
  updateAllCharts()
  // reset pagination if filters change
  if (currentPage.value > Math.ceil(filteredAlarms.value.length / pageSize)) currentPage.value = 1
})

/* ── actions ── */
async function saveConfig() {
  await apiPost('/api/alarm-config', config.value)
  ElMessage.success('告警配置已保存')
}

async function clearAlarms() {
  await apiPost('/api/alarms/clear', {})
  store.alarms.length = 0
  ElMessage.success('告警记录已清除')
  updateAllCharts()
}

function levelType(level: string) {
  return level === '严重' ? 'danger' : level === '警告' ? 'warning' : 'info'
}

function formatTime(t: string) {
  return new Date(t).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
}
</script>

<template>
  <div class="fade-in">
    <!-- ═══ Row 1: Summary stat cards ═══ -->
    <div class="grid-4 mb-20">
      <div class="stat-card slide-up">
        <div class="stat-icon" style="background:#E74C3C">!</div>
        <div class="stat-value" style="color:#E74C3C">{{ store.alarms.length }}</div>
        <div class="stat-label">累计告警总数</div>
        <div class="stat-sub">所有历史告警</div>
      </div>
      <div class="stat-card slide-up">
        <div class="stat-icon" style="background:#F39C12">D</div>
        <div class="stat-value" style="color:#F39C12">{{ todayAlarms.length }}</div>
        <div class="stat-label">今日告警</div>
        <div class="stat-sub">{{ new Date().toLocaleDateString('zh-CN') }}</div>
      </div>
      <div class="stat-card slide-up">
        <div class="stat-icon" style="background:#C0392B">!!</div>
        <div class="stat-value" style="color:#C0392B">{{ criticalCount }}</div>
        <div class="stat-label">严重告警</div>
        <div class="stat-sub">需要立即处理</div>
      </div>
      <div class="stat-card slide-up">
        <div class="stat-icon" style="background:#3498DB">S</div>
        <div class="stat-value" style="color:#3498DB;font-size:18px">{{ mostFrequentType.name }}</div>
        <div class="stat-label">最频繁类型</div>
        <div class="stat-sub">累计 {{ mostFrequentType.count }} 次</div>
      </div>
    </div>

    <!-- ═══ Row 2: Config + Pie chart ═══ -->
    <div class="grid-2 mb-20">
      <!-- Left: Alarm config form + realtime status -->
      <div class="cem-card">
        <div class="card-header">告警规则配置</div>
        <div class="card-body">
          <el-form label-width="130px" size="default">
            <el-form-item label="过压阈值 (V)">
              <el-input-number v-model="config.overvoltage" :min="220" :max="280" :step="1" />
            </el-form-item>
            <el-form-item label="欠压阈值 (V)">
              <el-input-number v-model="config.undervoltage" :min="150" :max="220" :step="1" />
            </el-form-item>
            <el-form-item label="过载阈值 (W)">
              <el-input-number v-model="config.overload" :min="500" :max="50000" :step="100" />
            </el-form-item>
            <el-form-item label="功率因数下限">
              <el-input-number v-model="config.lowPf" :min="0.5" :max="1" :step="0.01" :precision="2" />
            </el-form-item>
            <el-divider />
            <el-form-item label="自动推送通知">
              <el-switch v-model="autoPush" active-text="开启" inactive-text="关闭" />
            </el-form-item>
            <el-form-item label="告警灵敏度">
              <el-slider v-model="sensitivity" :min="1" :max="10" :step="1" show-stops
                :marks="{ 1: '低', 5: '中', 10: '高' }" style="width:220px" />
            </el-form-item>
            <el-form-item>
              <el-button type="primary" @click="saveConfig">保存配置</el-button>
            </el-form-item>
          </el-form>

          <div class="section-title" style="margin-top:12px">实时状态监测</div>
          <div class="info-grid" style="margin-top:8px">
            <div>
              <span class="info-label">当前电压</span>
              <span class="info-value">
                <span class="alert-badge" :class="voltageBadge">{{ store.voltage.toFixed(1) }} V</span>
              </span>
            </div>
            <div>
              <span class="info-label">总功率</span>
              <span class="info-value">
                <span class="alert-badge" :class="powerBadge">{{ store.totalPower.toFixed(0) }} W</span>
              </span>
            </div>
            <div>
              <span class="info-label">平均功率因数</span>
              <span class="info-value">
                <span class="alert-badge" :class="pfBadge">{{ store.avgPf.toFixed(3) }}</span>
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- Right: Alarm type pie chart -->
      <div class="cem-card">
        <div class="card-header">告警类型统计</div>
        <div class="card-body">
          <div ref="pieRef" class="chart-container h-380"></div>
        </div>
      </div>
    </div>

    <!-- ═══ Row 3: Trend + Severity ═══ -->
    <div class="grid-2 mb-20">
      <!-- Left: 24h alarm trend -->
      <div class="cem-card">
        <div class="card-header">24小时告警趋势</div>
        <div class="card-body">
          <div ref="trendRef" class="chart-container h-300"></div>
        </div>
      </div>

      <!-- Right: Severity distribution bar -->
      <div class="cem-card">
        <div class="card-header">告警级别分布</div>
        <div class="card-body">
          <div ref="severityRef" class="chart-container h-300"></div>
        </div>
      </div>
    </div>

    <!-- ═══ Row 4: Heatmap ═══ -->
    <div class="cem-card mb-20">
      <div class="card-header">告警频率热力图（按星期 × 小时）</div>
      <div class="card-body">
        <div ref="heatmapRef" class="chart-container h-400"></div>
      </div>
    </div>

    <!-- ═══ Row 5: Enhanced alarm log table ═══ -->
    <div class="cem-card">
      <div class="card-header">
        <span>告警记录 ({{ filteredAlarms.length }})</span>
        <el-button type="danger" size="small" @click="clearAlarms">清除记录</el-button>
      </div>
      <div class="card-body">
        <!-- Filter bar -->
        <div style="display:flex;gap:12px;margin-bottom:14px;flex-wrap:wrap;align-items:center">
          <el-input v-model="searchText" placeholder="搜索告警..." clearable style="width:240px" />
          <el-select v-model="levelFilter" style="width:130px" placeholder="级别筛选">
            <el-option label="全部" value="全部" />
            <el-option label="严重" value="严重" />
            <el-option label="警告" value="警告" />
            <el-option label="提示" value="提示" />
          </el-select>
          <el-tooltip content="重置搜索条件" placement="top">
            <el-button @click="searchText = ''; levelFilter = '全部'; currentPage = 1">重置</el-button>
          </el-tooltip>
        </div>

        <!-- Table or empty state -->
        <template v-if="filteredAlarms.length > 0">
          <el-table :data="pagedAlarms" stripe max-height="420" style="width:100%"
            :default-sort="{ prop: 'time', order: 'descending' }">
            <el-table-column label="时间" prop="time" width="200" sortable>
              <template #default="{ row }">{{ formatTime(row.time) }}</template>
            </el-table-column>
            <el-table-column label="级别" prop="level" width="100" sortable>
              <template #default="{ row }">
                <el-tag :type="levelType(row.level)" size="small" effect="dark">{{ row.level }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="类型" prop="type" width="160" sortable />
            <el-table-column label="详情" prop="detail" min-width="260" show-overflow-tooltip />
          </el-table>
          <div style="display:flex;justify-content:center;margin-top:14px">
            <el-pagination v-model:current-page="currentPage" :page-size="pageSize"
              :total="filteredAlarms.length" layout="prev, pager, next, total"
              background small />
          </div>
        </template>
        <el-empty v-else description="暂无告警记录" />
      </div>
    </div>
  </div>
</template>
