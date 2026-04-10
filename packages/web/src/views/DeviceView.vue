<script setup lang="ts">
import { ref, computed, onMounted, watch, nextTick } from 'vue'
import { apiGet, apiPost, api } from '@/composables/useApi'
import { useECharts } from '@/composables/useECharts'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { DeviceInfo, DevicePreset, DeviceChannel, DeviceModel, CircuitType, ScanStatus, DiscoveredDevice } from '@cem/shared'
import {
  CIRCUIT_TYPE_LABELS, CIRCUIT_TYPE_ICONS, DEVICE_MODEL_INFO,
  CT_RATIO_OPTIONS, PROTOCOL_INFO,
} from '@cem/shared'
import { useChannels, loadChannels, reloadChannels } from '@/composables/useChannels'
import { isDemoMode } from '@/demo/index'
const { channelColors } = useChannels()
const demoMode = isDemoMode()

const apiPut = <T,>(url: string, body: unknown) => api<T>(url, { method: 'PUT', body: JSON.stringify(body) })
const apiDelete = <T,>(url: string) => api<T>(url, { method: 'DELETE' })

/* ── reactive state ── */
const devices = ref<DeviceInfo[]>([])
const presets = ref<DevicePreset[]>([])
const stats = ref({ total: 0, online: 0, offline: 0, pending: 0, unconfigured: 0, totalChannels: 0 })
const loading = ref(false)


/* ── discovery state ── */
const scanDialogVisible = ref(false)
const scanStatus = ref<ScanStatus>({ scanning: false, progress: 0, found: [], scannedCount: 0, totalCount: 0, startedAt: null, error: null })
let scanPollTimer: ReturnType<typeof setInterval> | null = null

async function startScan() {
  scanDialogVisible.value = true
  scanStatus.value = { scanning: true, progress: 0, found: [], scannedCount: 0, totalCount: 254, startedAt: new Date().toISOString(), error: null }
  try {
    await apiPost('/api/discovery/scan', {})
  } catch (e: any) { ElMessage.error('启动扫描失败: ' + e.message); return }
  // 开始轮询
  if (scanPollTimer) clearInterval(scanPollTimer)
  scanPollTimer = setInterval(async () => {
    try {
      scanStatus.value = await apiGet<ScanStatus>('/api/discovery/status')
      if (!scanStatus.value.scanning) {
        if (scanPollTimer) { clearInterval(scanPollTimer); scanPollTimer = null }
      }
    } catch { /* ignore */ }
  }, 1000)
}

async function cancelScan() {
  try { await apiPost('/api/discovery/cancel', {}) } catch { /* ignore */ }
  if (scanPollTimer) { clearInterval(scanPollTimer); scanPollTimer = null }
}

async function registerDiscovered(d: DiscoveredDevice) {
  try {
    await apiPost('/api/discovery/register', { ip: d.ip, mac: d.mac, name: d.title })
    ElMessage.success(`已注册: ${d.title}`)
    d.alreadyRegistered = true
    await loadAll(); await reloadChannels()
  } catch (e: any) { ElMessage.error('注册失败: ' + e.message) }
}

async function registerAllDiscovered() {
  const newDevices = scanStatus.value.found.filter(d => !d.alreadyRegistered && d.mac !== '未知')
  for (const d of newDevices) await registerDiscovered(d)
}

const addDialogVisible = ref(false)
const addStep = ref(0)
const newDevice = ref({ deviceId: '', name: '', mac: '', ip: '', model: 'ATM90E32AS_MAIN' as DeviceModel, location: '', tagsInput: '' })
const newChannels = ref<DeviceChannel[]>([])

const detailVisible = ref(false)
const detailDevice = ref<DeviceInfo | null>(null)
const detailTab = ref('info')
const detailChannels = ref<DeviceChannel[]>([])
const editingName = ref(false), editingLocation = ref(false), editingTags = ref(false)
const editName = ref(''), editLocation = ref(''), editTagsInput = ref('')
const esphomeYaml = ref('')



const topoRef = ref<HTMLElement | null>(null)
const topoChart = useECharts(topoRef)

/* ── computed ── */
const unconfiguredDevices = computed(() => devices.value.filter(d => !d.configured))
const modelOptions = computed(() => Object.entries(DEVICE_MODEL_INFO).map(([k, v]) => ({ value: k, label: v.name })))
const circuitOptions = computed(() =>
  Object.entries(CIRCUIT_TYPE_LABELS).map(([k, v]) => ({ value: k, label: `${CIRCUIT_TYPE_ICONS[k as CircuitType]} ${v}` })))
const phaseOptions = [{ value: 'A', label: 'A相' }, { value: 'B', label: 'B相' }, { value: 'C', label: 'C相' }, { value: 'single', label: '单相' }]

/* ── helpers ── */
async function loadAll() {
  loading.value = true
  try {
    const [d, s, p] = await Promise.all([
      apiGet<DeviceInfo[]>('/api/devices'), apiGet<typeof stats.value>('/api/devices/stats'), apiGet<DevicePreset[]>('/api/devices/presets')])
    devices.value = d; stats.value = s; presets.value = p
  } catch (e: any) { ElMessage.error('加载设备数据失败: ' + e.message) }
  finally { loading.value = false }
}

function relativeTime(iso: string): string {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000)
  if (diff < 60) return `${diff}秒前`
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`
  return `${Math.floor(diff / 86400)}天前`
}
function rssiLevel(rssi: number) {
  if (rssi > -50) return { label: '优秀', pct: 100, color: '#2ECC71' }
  if (rssi > -70) return { label: '良好', pct: 70, color: '#3498DB' }
  if (rssi > -85) return { label: '一般', pct: 40, color: '#F39C12' }
  return { label: '较差', pct: 15, color: '#E74C3C' }
}
function statusColor(s: string) { return ({ online: '#2ECC71', offline: '#BDC3C7', pending: '#F39C12', error: '#E74C3C' } as Record<string,string>)[s] || '#BDC3C7' }
function statusLabel(s: string) { return ({ online: '在线', offline: '离线', pending: '待配置', error: '异常' } as Record<string,string>)[s] || s }
function formatUptime(sec: number) {
  if (sec < 60) return `${sec}秒`
  if (sec < 3600) return `${Math.floor(sec / 60)}分${sec % 60}秒`
  return `${Math.floor(sec / 3600)}小时${Math.floor((sec % 3600) / 60)}分`
}
function getRowClass({ row }: { row: DeviceInfo }) { return row.configured ? '' : 'unconfigured-row' }


/* ── add device wizard ── */
function openAddDialog() {
  addStep.value = 0; newChannels.value = []
  newDevice.value = { deviceId: '', name: '', mac: '', ip: '', model: 'ATM90E32AS_MAIN', location: '', tagsInput: '' }
  addDialogVisible.value = true
}
function addStepNext() {
  if (addStep.value === 0 && (!newDevice.value.deviceId || !newDevice.value.name || !newDevice.value.mac)) {
    ElMessage.warning('请填写必要信息（设备ID、名称、MAC地址）'); return
  }
  if (addStep.value === 1 && !newChannels.value.length) initEmptyChannels()
  addStep.value = Math.min(3, addStep.value + 1)
}
function addStepPrev() { addStep.value = Math.max(0, addStep.value - 1) }
function applyPresetToNew(preset: DevicePreset) { newChannels.value = preset.channels.map((ch, i) => ({ ...ch, index: i })); addStep.value = 2 }
function initEmptyChannels() {
  const max = DEVICE_MODEL_INFO[newDevice.value.model].maxChannels
  newChannels.value = Array.from({ length: max }, (_, i) => ({
    index: i, label: `通道${i + 1}`, circuitType: 'other' as CircuitType,
    ratedPower: 1000, ctRatio: 100, phase: 'single' as const, enabled: true, location: '',
  }))
}
async function confirmAddDevice() {
  try {
    const tags = newDevice.value.tagsInput ? newDevice.value.tagsInput.split(',').map(s => s.trim()).filter(Boolean) : []
    const res = await apiPost<{ status: string; device: DeviceInfo }>('/api/devices', {
      deviceId: newDevice.value.deviceId, name: newDevice.value.name, mac: newDevice.value.mac, ip: newDevice.value.ip,
      model: newDevice.value.model, location: newDevice.value.location, tags })
    if (newChannels.value.length) await apiPut(`/api/devices/${res.device.id}/channels`, { channels: newChannels.value })
    ElMessage.success('设备添加成功'); addDialogVisible.value = false; await loadAll(); await reloadChannels()
  } catch (e: any) { ElMessage.error('添加失败: ' + e.message) }
}

/* ── device detail ── */
function openDetail(device: DeviceInfo) {
  detailDevice.value = { ...device }; detailChannels.value = device.channels.map(ch => ({ ...ch }))
  detailTab.value = 'info'; editingName.value = editingLocation.value = editingTags.value = false
  editName.value = device.name; editLocation.value = device.location; editTagsInput.value = device.tags.join(', ')
  esphomeYaml.value = ''; detailVisible.value = true
}
async function saveDeviceField(field: 'name' | 'location' | 'tags') {
  if (!detailDevice.value) return
  const body: Record<string, unknown> = {}
  if (field === 'name') { body.name = editName.value; editingName.value = false }
  if (field === 'location') { body.location = editLocation.value; editingLocation.value = false }
  if (field === 'tags') { body.tags = editTagsInput.value.split(',').map(s => s.trim()).filter(Boolean); editingTags.value = false }
  try {
    await apiPut(`/api/devices/${detailDevice.value.id}`, body); ElMessage.success('已更新'); await loadAll(); await reloadChannels()
    const u = devices.value.find(d => d.id === detailDevice.value!.id); if (u) detailDevice.value = { ...u }
  } catch (e: any) { ElMessage.error('更新失败: ' + e.message) }
}
async function toggleApHidden() {
  if (!detailDevice.value) return
  try {
    await apiPut(`/api/devices/${detailDevice.value.id}`, { apHidden: detailDevice.value.apHidden })
    ElMessage.success('AP 设置已保存，需重新生成 YAML 并烧录固件')
  } catch (e: any) { ElMessage.error('保存失败: ' + e.message) }
}

async function saveDetailChannels() {
  if (!detailDevice.value) return
  try {
    await apiPut(`/api/devices/${detailDevice.value.id}/channels`, { channels: detailChannels.value })
    ElMessage.success('通道配置已保存'); await loadAll(); await reloadChannels()
    const u = devices.value.find(d => d.id === detailDevice.value!.id)
    if (u) { detailDevice.value = { ...u }; detailChannels.value = u.channels.map(ch => ({ ...ch })) }
  } catch (e: any) { ElMessage.error('保存失败: ' + e.message) }
}
async function applyPresetToDetail(presetId: string) {
  if (!detailDevice.value) return
  try {
    await apiPost(`/api/devices/${detailDevice.value.id}/apply-preset`, { presetId }); ElMessage.success('预设已应用'); await loadAll(); await reloadChannels()
    const u = devices.value.find(d => d.id === detailDevice.value!.id)
    if (u) { detailDevice.value = { ...u }; detailChannels.value = u.channels.map(ch => ({ ...ch })) }
  } catch (e: any) { ElMessage.error('应用失败: ' + e.message) }
}
async function loadEsphomeYaml() {
  if (!detailDevice.value) return
  try { esphomeYaml.value = (await apiGet<{ yaml: string }>(`/api/devices/${detailDevice.value.id}/esphome-yaml`)).yaml }
  catch (e: any) { ElMessage.error('获取YAML失败: ' + e.message) }
}
async function deleteDevice(id: string) {
  try { await apiDelete(`/api/devices/${id}`); ElMessage.success('设备已删除'); await loadAll(); await reloadChannels() }
  catch (e: any) { ElMessage.error('删除失败: ' + e.message) }
}
async function confirmDelete(id: string, name: string) {
  try {
    await ElMessageBox.confirm(`确认删除设备「${name}」？`, '删除设备', { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' })
    await deleteDevice(id)
  } catch { /* 取消 */ }
}

/* ── network groups ── */
const networks = ref<any[]>([])
const networkStats = ref<any[]>([])
const addNetworkVisible = ref(false)
const newNetwork = ref({ name: '', parentId: '' as string | null, level: 'building' as string, description: '' })
const editNetworkVisible = ref(false)
const editNetwork = ref({ id: '', name: '', parentId: '' as string | null, level: 'building' as string, description: '' })
const moveDeviceVisible = ref(false)
const moveDeviceId = ref(''), moveTargetGroupId = ref('')
const levelLabels: Record<string, string> = { area: '区域', building: '楼栋', floor: '楼层', room: '房间', custom: '自定义' }

async function loadNetworks() {
  try {
    const [n, s] = await Promise.all([
      apiGet<any[]>('/api/networks'), apiGet<any[]>('/api/networks/stats')])
    networks.value = n; networkStats.value = s
  } catch { /* ignore */ }
}
async function createNetwork() {
  if (!newNetwork.value.name) { ElMessage.warning('请输入分组名称'); return }
  try {
    await apiPost('/api/networks', {
      name: newNetwork.value.name,
      parentId: newNetwork.value.parentId || null,
      level: newNetwork.value.level,
      description: newNetwork.value.description,
    })
    ElMessage.success('分组已创建'); addNetworkVisible.value = false
    await loadNetworks(); await loadAll()
  } catch (e: any) { ElMessage.error('创建失败: ' + e.message) }
}
function openEditNetwork(group: any) {
  editNetwork.value = { id: group.id, name: group.name, parentId: group.parentId || '', level: group.level, description: group.description || '' }
  editNetworkVisible.value = true
}
async function saveEditNetwork() {
  if (!editNetwork.value.name) { ElMessage.warning('请输入分组名称'); return }
  try {
    await apiPut(`/api/networks/${editNetwork.value.id}`, {
      name: editNetwork.value.name,
      parentId: editNetwork.value.parentId || null,
      level: editNetwork.value.level,
      description: editNetwork.value.description,
    })
    ElMessage.success('分组已更新'); editNetworkVisible.value = false
    await loadNetworks(); await nextTick(); updateTopology()
  } catch (e: any) { ElMessage.error('更新失败: ' + e.message) }
}
async function deleteNetwork(id: string) {
  try { await apiDelete(`/api/networks/${id}`); ElMessage.success('分组已删除'); await loadNetworks(); await loadAll() }
  catch (e: any) { ElMessage.error('删除失败: ' + e.message) }
}
function openMoveDevice(deviceId: string) {
  moveDeviceId.value = deviceId; moveTargetGroupId.value = ''; moveDeviceVisible.value = true
}
async function confirmMoveDevice() {
  if (!moveTargetGroupId.value) { ElMessage.warning('请选择目标分组'); return }
  try {
    await apiPost(`/api/networks/${moveTargetGroupId.value}/devices`, { deviceId: moveDeviceId.value })
    ElMessage.success('设备已加入分组'); moveDeviceVisible.value = false; await loadNetworks(); await loadAll()
  } catch (e: any) { ElMessage.error('操作失败: ' + e.message) }
}

/* ── topology chart ── */
async function updateTopology() {
  try {
    const topo = await apiGet<{ nodes: any[]; links: any[]; categories: any[] }>('/api/networks/topology')
    // Fallback: assign colors if categories don't have them
    const fallbackColors = ['#E74C3C', '#3498DB', '#2ECC71', '#F39C12', '#9B59B6', '#1ABC9C', '#2C3E50']
    topo.categories.forEach((c: any, i: number) => {
      if (!c.itemStyle) c.itemStyle = { color: fallbackColors[i] || '#999' }
    })
    // Label colors per category (slightly darker for readability)
    const catLabelColors = ['#C0392B', '#2471A3', '#1E8449', '#CA6F1E', '#6C3483']
    topo.nodes.forEach((n: any) => {
      const sz = n.symbolSize
      n.label = {
        show: true,
        fontSize: sz >= 55 ? 14 : sz >= 40 ? 13 : sz >= 28 ? 11 : sz >= 18 ? 10 : 9,
        position: sz >= 28 ? 'bottom' : 'right',
        color: catLabelColors[n.category] || '#555',
        fontWeight: sz >= 40 ? 'bold' : 'normal',
      }
    })
    topoChart.setOption({
      tooltip: { formatter: (p: any) => p.dataType === 'node' ? `${p.name}${p.data?.value ? ' (' + p.data.value + ')' : ''}` : '' },
      legend: { data: topo.categories.map((c: any) => c.name), top: 4, textStyle: { fontSize: 11 } },
      series: [{ type: 'graph', layout: 'force', roam: true, draggable: true,
        categories: topo.categories, nodes: topo.nodes, links: topo.links,
        force: { repulsion: 400, gravity: 0.04, edgeLength: [60, 220] },
        lineStyle: { curveness: 0.15, opacity: 0.6 },
        emphasis: { focus: 'adjacency', lineStyle: { width: 3 } } }],
    }, true)
  } catch { /* ignore */ }
}

/* ── lifecycle ── */
onMounted(async () => { await loadChannels(); await Promise.all([loadAll(), loadNetworks()]); await nextTick(); updateTopology() })
watch(devices, () => { nextTick(() => { loadNetworks(); updateTopology() }) }, { deep: true })
</script>

<template>
  <div class="fade-in">
    <!-- Section 1: Stats Overview -->
    <div class="grid-4 mb-20">
      <div class="stat-card slide-up">
        <div class="stat-icon" style="background:#2C3E50">#</div>
        <div class="stat-value">{{ stats.total }}</div>
        <div class="stat-label">设备总数</div><div class="stat-sub">已注册硬件设备</div>
      </div>
      <div class="stat-card slide-up">
        <div class="stat-icon" style="background:#2ECC71">ON</div>
        <div class="stat-value" style="color:#2ECC71">{{ stats.online }}</div>
        <div class="stat-label">在线设备</div><div class="stat-sub">正常运行中</div>
      </div>
      <div class="stat-card slide-up">
        <div class="stat-icon" style="background:#F39C12">!</div>
        <div class="stat-value" style="color:#F39C12">{{ stats.unconfigured }}</div>
        <div class="stat-label">未配置</div><div class="stat-sub">等待用户配置</div>
      </div>
      <div class="stat-card slide-up">
        <div class="stat-icon" style="background:#3498DB">CH</div>
        <div class="stat-value" style="color:#3498DB">{{ stats.totalChannels }}</div>
        <div class="stat-label">活跃通道</div><div class="stat-sub">已启用监测通道</div>
      </div>
    </div>

    <!-- Unconfigured Alert -->
    <el-alert
      v-if="unconfiguredDevices.length > 0"
      :title="`有 ${unconfiguredDevices.length} 台未知设备等待配置`"
      description="未配置的设备不会出现在实时数据和统计视图中。请在下方设备列表点击「去配置」完成设备接入。"
      type="warning"
      :closable="false"
      show-icon
      class="mb-20"
    />

    <!-- Section 3: Device List -->
    <div class="cem-card mb-20">
      <div class="card-header">
        <span>已注册设备 ({{ devices.length }})</span>
        <div style="display:flex;gap:8px">
          <el-button type="success" size="small" @click="startScan">扫描网络</el-button>
          <el-button type="primary" size="small" @click="openAddDialog">手动添加</el-button>
        </div>
      </div>
      <div class="card-body" style="padding:0">
        <el-table :data="devices" stripe style="width:100%" v-loading="loading" :row-class-name="getRowClass">
          <el-table-column label="状态" width="70" align="center">
            <template #default="{ row }">
              <el-tooltip :content="statusLabel(row.status)">
                <span class="dev-status-dot" :style="{ backgroundColor: statusColor(row.status) }"></span>
              </el-tooltip>
            </template>
          </el-table-column>
          <el-table-column label="设备名称" min-width="200">
            <template #default="{ row }">
              <div style="font-weight:700">
                {{ row.name }}
                <el-tag v-if="!row.configured" type="warning" size="small" style="margin-left:4px">未配置</el-tag>
              </div>
              <div style="font-size:12px;color:#7f8c8d">{{ row.deviceId }}</div>
            </template>
          </el-table-column>
          <el-table-column label="MAC" width="150">
            <template #default="{ row }"><span style="font-family:monospace;font-size:12px">{{ row.mac }}</span></template>
          </el-table-column>
          <el-table-column prop="ip" label="IP地址" width="130" />
          <el-table-column label="型号" width="140">
            <template #default="{ row }">{{ DEVICE_MODEL_INFO[row.model as DeviceModel]?.name ?? row.model }}</template>
          </el-table-column>
          <el-table-column label="通道" width="100" align="center">
            <template #default="{ row }">{{ row.channels.filter((c: DeviceChannel) => c.enabled).length }}/{{ row.channels.length }} 启用</template>
          </el-table-column>
          <el-table-column label="WiFi信号" width="130">
            <template #default="{ row }">
              <el-tooltip :content="`${row.wifiRssi} dBm (${rssiLevel(row.wifiRssi).label})`">
                <el-progress :percentage="rssiLevel(row.wifiRssi).pct" :color="rssiLevel(row.wifiRssi).color" :stroke-width="10" :show-text="false" style="width:80px" />
              </el-tooltip>
            </template>
          </el-table-column>
          <el-table-column label="标签" min-width="120">
            <template #default="{ row }"><el-tag v-for="tag in row.tags" :key="tag" size="small" style="margin:2px">{{ tag }}</el-tag></template>
          </el-table-column>
          <el-table-column label="最后上线" width="110">
            <template #default="{ row }">{{ relativeTime(row.lastSeen) }}</template>
          </el-table-column>
          <el-table-column label="网络分组" width="120">
            <template #default="{ row }">
              <span v-if="row.networkGroupId">{{ networks.find((n: any) => n.id === row.networkGroupId)?.name || '-' }}</span>
              <el-tag v-else size="small" type="info">未分组</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="230" fixed="right">
            <template #default="{ row }">
              <el-button v-if="!row.configured" type="warning" size="small" @click="openDetail(row)">去配置</el-button>
              <el-button v-else size="small" @click="openDetail(row)">配置</el-button>
              <el-button size="small" type="info" @click="openMoveDevice(row.id)">分组</el-button>
              <el-button v-if="row.id !== 'dev_000000000001'" size="small" type="danger" @click="confirmDelete(row.id, row.name)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-empty v-if="devices.length === 0 && !loading" description="暂无注册设备，请添加" />
      </div>
    </div>

    <!-- Section 4: Network Groups -->
    <div class="cem-card mb-20">
      <div class="card-header">
        <span>网络分组管理</span>
        <el-button type="primary" size="small" @click="addNetworkVisible = true">新建分组</el-button>
      </div>
      <div class="card-body">
        <div class="network-tree" v-if="networkStats.length > 0">
          <template v-for="root in networkStats" :key="root.id">
            <div class="net-node net-root">
              <div class="net-header">
                <span class="net-icon">A</span>
                <span class="net-name">{{ root.name }}</span>
                <el-tag size="small" type="info">{{ levelLabels[root.level] || root.level }}</el-tag>
                <span class="net-stat">{{ root.deviceCount }} 设备 · {{ root.totalChannels }} 通道</span>
                <span style="flex:1"></span>
                <el-button size="small" type="primary" link @click="openEditNetwork(networks.find((n: any) => n.id === root.id))">编辑</el-button>
                <el-popconfirm title="确认删除此分组？" @confirm="deleteNetwork(root.id)">
                  <template #reference><el-button size="small" type="danger" link>删除</el-button></template>
                </el-popconfirm>
              </div>
              <div v-if="root.children && root.children.length > 0" class="net-children">
                <div v-for="child in root.children" :key="child.id" class="net-node net-child">
                  <div class="net-header">
                    <span class="net-icon">{{ child.level === 'custom' ? 'N' : 'B' }}</span>
                    <span class="net-name">{{ child.name }}</span>
                    <el-tag size="small" type="info">{{ levelLabels[child.level] || child.level }}</el-tag>
                    <span class="net-stat">{{ child.deviceCount }} 设备 · {{ child.totalChannels }} 通道</span>
                    <span style="flex:1"></span>
                    <el-button size="small" type="primary" link @click="openEditNetwork(networks.find((n: any) => n.id === child.id))">编辑</el-button>
                    <el-popconfirm title="确认删除？" @confirm="deleteNetwork(child.id)">
                      <template #reference><el-button size="small" type="danger" link>删除</el-button></template>
                    </el-popconfirm>
                  </div>
                  <div v-if="child.children && child.children.length > 0" class="net-children">
                    <div v-for="gc in child.children" :key="gc.id" class="net-node net-grandchild">
                      <div class="net-header">
                        <span class="net-icon">R</span>
                        <span class="net-name">{{ gc.name }}</span>
                        <el-tag size="small" type="info">{{ levelLabels[gc.level] || gc.level }}</el-tag>
                        <span class="net-stat">{{ gc.deviceCount }} 设备 · {{ gc.totalChannels }} 通道</span>
                        <span style="flex:1"></span>
                        <el-button size="small" type="primary" link @click="openEditNetwork(networks.find((n: any) => n.id === gc.id))">编辑</el-button>
                        <el-popconfirm title="确认删除？" @confirm="deleteNetwork(gc.id)">
                          <template #reference><el-button size="small" type="danger" link>删除</el-button></template>
                        </el-popconfirm>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </template>
        </div>
        <el-empty v-else description="暂无网络分组" />
      </div>
    </div>

    <!-- Section 5: Topology + Architecture -->
    <div :class="demoMode ? 'mb-20' : 'grid-2 mb-20'">
      <div class="cem-card">
        <div class="card-header">网络拓扑图</div>
        <div class="card-body"><div ref="topoRef" class="chart-container" :style="{ height: demoMode ? '520px' : '400px' }"></div></div>
      </div>
      <div v-if="!demoMode" class="cem-card">
        <div class="card-header">系统集成架构</div>
        <div class="card-body">
          <div class="arch-flow">
            <div class="arch-node arch-hw">ESP32 + ATM90E32AS</div><div class="arch-arrow">WiFi</div>
            <div class="arch-node arch-proto">ESPHome / MQTT / HTTP</div><div class="arch-arrow">TCP/IP</div>
            <div class="arch-node arch-ha">Home Assistant</div><div class="arch-arrow">写入</div>
            <div class="arch-node arch-db">InfluxDB</div><div class="arch-arrow">查询</div>
            <div class="arch-node arch-be">Fastify 后端</div><div class="arch-arrow">API</div>
            <div class="arch-node arch-fe">Vue 前端</div>
          </div>
          <el-divider />
          <div class="section-title">支持的接入协议</div>
          <div class="info-grid">
            <template v-for="(info, key) in PROTOCOL_INFO" :key="key">
              <span class="info-label">{{ info.name }}</span>
              <span class="info-value" style="text-align:left">{{ info.description }} (端口: {{ info.port }})</span>
            </template>
          </div>
        </div>
      </div>
    </div>

    <!-- Network Discovery Dialog -->
    <el-dialog v-model="scanDialogVisible" title="网络设备发现" width="850px" @close="cancelScan">
      <div v-if="scanStatus.scanning" style="margin-bottom:20px">
        <div style="margin-bottom:8px;color:#7f8c8d">
          正在扫描局域网... ({{ scanStatus.scannedCount }}/{{ scanStatus.totalCount }})
        </div>
        <el-progress :percentage="scanStatus.progress" :stroke-width="16" striped striped-flow />
      </div>
      <div v-else-if="scanStatus.error" style="margin-bottom:16px">
        <el-alert :title="scanStatus.error" type="error" :closable="false" />
      </div>
      <div v-else-if="scanStatus.progress === 100" style="margin-bottom:12px">
        <el-alert :title="`扫描完成，发现 ${scanStatus.found.length} 个 ESPHome 设备`" :type="scanStatus.found.length > 0 ? 'success' : 'info'" :closable="false" show-icon />
      </div>

      <el-table v-if="scanStatus.found.length > 0" :data="scanStatus.found" stripe style="width:100%" max-height="400">
        <el-table-column label="设备名称" min-width="180">
          <template #default="{ row }">
            <div style="font-weight:600">{{ row.title }}</div>
            <div style="font-size:12px;color:#7f8c8d">{{ row.deviceId }}</div>
          </template>
        </el-table-column>
        <el-table-column prop="ip" label="IP 地址" width="140">
          <template #default="{ row }"><span style="font-family:monospace">{{ row.ip }}</span></template>
        </el-table-column>
        <el-table-column label="MAC 地址" width="160">
          <template #default="{ row }"><span style="font-family:monospace;font-size:12px">{{ row.mac }}</span></template>
        </el-table-column>
        <el-table-column label="通道" width="60" align="center">
          <template #default="{ row }">{{ row.channels }}</template>
        </el-table-column>
        <el-table-column label="操作" width="100" align="center" fixed="right">
          <template #default="{ row }">
            <el-tag v-if="row.alreadyRegistered" type="info" size="small">已注册</el-tag>
            <el-button v-else-if="row.mac === '未知'" size="small" type="warning" disabled>MAC未知</el-button>
            <el-button v-else size="small" type="primary" @click="registerDiscovered(row)">注册</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-else-if="!scanStatus.scanning && scanStatus.progress === 100" description="未发现 ESPHome 设备" />

      <template #footer>
        <el-button v-if="scanStatus.scanning" type="danger" @click="cancelScan">取消扫描</el-button>
        <el-button v-if="!scanStatus.scanning && scanStatus.found.some(d => !d.alreadyRegistered && d.mac !== '未知')"
          type="success" @click="registerAllDiscovered">全部注册</el-button>
        <el-button v-if="!scanStatus.scanning" @click="startScan">重新扫描</el-button>
        <el-button @click="scanDialogVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <!-- Section 4: Add Device Dialog -->
    <el-dialog v-model="addDialogVisible" title="添加新设备" width="780px" destroy-on-close>
      <el-steps :active="addStep" finish-status="success" style="margin-bottom:24px">
        <el-step title="基本信息" /><el-step title="选择方案" /><el-step title="通道配置" /><el-step title="完成" />
      </el-steps>
      <!-- Step 0: Basic Info -->
      <div v-show="addStep === 0">
        <el-form label-width="100px">
          <el-form-item label="设备ID" required><el-input v-model="newDevice.deviceId" placeholder="ESPHome 设备名 (如 energy-monitor-01)" /></el-form-item>
          <el-form-item label="设备名称" required><el-input v-model="newDevice.name" placeholder="用户自定义名称" /></el-form-item>
          <el-form-item label="MAC地址" required><el-input v-model="newDevice.mac" placeholder="AA:BB:CC:DD:EE:FF" /></el-form-item>
          <el-form-item label="IP地址"><el-input v-model="newDevice.ip" placeholder="192.168.1.100" /></el-form-item>
          <el-form-item label="硬件型号">
            <el-select v-model="newDevice.model" style="width:100%">
              <el-option v-for="m in modelOptions" :key="m.value" :label="m.label" :value="m.value" />
            </el-select>
          </el-form-item>
          <el-form-item label="安装位置"><el-input v-model="newDevice.location" placeholder="如：A栋配电间" /></el-form-item>
          <el-form-item label="标签"><el-input v-model="newDevice.tagsInput" placeholder="逗号分隔，如：A栋,配电间,一楼" /></el-form-item>
        </el-form>
      </div>
      <!-- Step 1: Select Preset -->
      <div v-show="addStep === 1">
        <el-alert title="选择一个预设方案快速配置通道，或点击 自定义配置 手动设置" type="info" :closable="false" style="margin-bottom:16px" />
        <div class="grid-2" style="gap:12px">
          <div v-for="preset in presets.filter(p => p.model === newDevice.model || newDevice.model === 'CUSTOM')"
            :key="preset.id" class="preset-card-sm" @click="applyPresetToNew(preset)">
            <span class="preset-icon-sm">{{ preset.icon }}</span>
            <div><div style="font-weight:600">{{ preset.name }}</div><div style="font-size:12px;color:#7f8c8d">{{ preset.channelCount }}通道 | {{ preset.description }}</div></div>
          </div>
        </div>
        <el-divider />
        <el-button @click="initEmptyChannels(); addStep = 2">自定义配置</el-button>
      </div>
      <!-- Step 2: Channel Config (reusable table) -->
      <div v-show="addStep === 2">
        <el-table :data="newChannels" stripe max-height="360" style="width:100%">
          <el-table-column label="#" width="50" align="center"><template #default="{ row }">{{ row.index }}</template></el-table-column>
          <el-table-column label="标签" min-width="120"><template #default="{ row }"><el-input v-model="row.label" size="small" /></template></el-table-column>
          <el-table-column label="回路类型" width="160"><template #default="{ row }"><el-select v-model="row.circuitType" size="small"><el-option v-for="c in circuitOptions" :key="c.value" :label="c.label" :value="c.value" /></el-select></template></el-table-column>
          <el-table-column label="额定功率(W)" width="120"><template #default="{ row }"><el-input-number v-model="row.ratedPower" :min="0" :step="100" size="small" controls-position="right" /></template></el-table-column>
          <el-table-column label="CT变比" width="140"><template #default="{ row }"><el-select v-model="row.ctRatio" size="small"><el-option v-for="ct in CT_RATIO_OPTIONS" :key="ct.value" :label="ct.label" :value="ct.value" /></el-select></template></el-table-column>
          <el-table-column label="相位" width="100"><template #default="{ row }"><el-select v-model="row.phase" size="small"><el-option v-for="p in phaseOptions" :key="p.value" :label="p.label" :value="p.value" /></el-select></template></el-table-column>
          <el-table-column label="启用" width="70" align="center"><template #default="{ row }"><el-switch v-model="row.enabled" size="small" /></template></el-table-column>
          <el-table-column label="位置" min-width="100"><template #default="{ row }"><el-input v-model="row.location" size="small" placeholder="安装位置" /></template></el-table-column>
        </el-table>
      </div>
      <!-- Step 3: Summary -->
      <div v-show="addStep === 3">
        <el-descriptions title="设备信息确认" :column="2" border size="small">
          <el-descriptions-item label="设备ID">{{ newDevice.deviceId }}</el-descriptions-item>
          <el-descriptions-item label="名称">{{ newDevice.name }}</el-descriptions-item>
          <el-descriptions-item label="MAC">{{ newDevice.mac }}</el-descriptions-item>
          <el-descriptions-item label="IP">{{ newDevice.ip || '-' }}</el-descriptions-item>
          <el-descriptions-item label="型号">{{ DEVICE_MODEL_INFO[newDevice.model]?.name }}</el-descriptions-item>
          <el-descriptions-item label="位置">{{ newDevice.location || '-' }}</el-descriptions-item>
          <el-descriptions-item label="标签" :span="2">{{ newDevice.tagsInput || '-' }}</el-descriptions-item>
          <el-descriptions-item label="通道数" :span="2">{{ newChannels.length }}个通道，{{ newChannels.filter(c => c.enabled).length }}个启用</el-descriptions-item>
        </el-descriptions>
        <el-divider />
        <el-table :data="newChannels" stripe size="small" max-height="220">
          <el-table-column prop="index" label="#" width="50" />
          <el-table-column prop="label" label="标签" />
          <el-table-column label="类型"><template #default="{ row }">{{ CIRCUIT_TYPE_ICONS[row.circuitType] }} {{ CIRCUIT_TYPE_LABELS[row.circuitType] }}</template></el-table-column>
          <el-table-column label="额定功率"><template #default="{ row }">{{ row.ratedPower }}W</template></el-table-column>
          <el-table-column label="CT变比"><template #default="{ row }">{{ row.ctRatio }}A</template></el-table-column>
          <el-table-column label="启用"><template #default="{ row }">{{ row.enabled ? '是' : '否' }}</template></el-table-column>
        </el-table>
      </div>
      <template #footer>
        <el-button @click="addStepPrev" :disabled="addStep === 0">上一步</el-button>
        <el-button v-if="addStep < 3" type="primary" @click="addStepNext">下一步</el-button>
        <el-button v-if="addStep === 3" type="primary" @click="confirmAddDevice">确认添加</el-button>
      </template>
    </el-dialog>

    <!-- Section 5: Device Detail Dialog -->
    <el-dialog v-model="detailVisible" :title="detailDevice?.name ?? '设备详情'" width="820px" destroy-on-close>
      <el-tabs v-model="detailTab">
        <el-tab-pane label="基本信息" name="info">
          <el-descriptions :column="2" border size="small" v-if="detailDevice">
            <el-descriptions-item label="设备名称">
              <template v-if="!editingName">{{ detailDevice.name }} <el-button size="small" link @click="editingName = true; editName = detailDevice!.name">编辑</el-button></template>
              <template v-else><el-input v-model="editName" size="small" style="width:160px" /><el-button size="small" type="primary" link @click="saveDeviceField('name')">保存</el-button><el-button size="small" link @click="editingName = false">取消</el-button></template>
            </el-descriptions-item>
            <el-descriptions-item label="设备ID">{{ detailDevice.deviceId }}</el-descriptions-item>
            <el-descriptions-item label="MAC地址"><span style="font-family:monospace">{{ detailDevice.mac }}</span></el-descriptions-item>
            <el-descriptions-item label="IP地址">{{ detailDevice.ip }}</el-descriptions-item>
            <el-descriptions-item label="硬件型号">{{ DEVICE_MODEL_INFO[detailDevice.model]?.name }}</el-descriptions-item>
            <el-descriptions-item label="固件版本">{{ detailDevice.firmware || '-' }}</el-descriptions-item>
            <el-descriptions-item label="开发板">{{ detailDevice.board || '-' }}</el-descriptions-item>
            <el-descriptions-item label="状态">
              <el-tag :type="detailDevice.status === 'online' ? 'success' : detailDevice.status === 'error' ? 'danger' : detailDevice.status === 'pending' ? 'warning' : 'info'" size="small">{{ statusLabel(detailDevice.status) }}</el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="安装位置">
              <template v-if="!editingLocation">{{ detailDevice.location || '-' }} <el-button size="small" link @click="editingLocation = true; editLocation = detailDevice!.location">编辑</el-button></template>
              <template v-else><el-input v-model="editLocation" size="small" style="width:160px" /><el-button size="small" type="primary" link @click="saveDeviceField('location')">保存</el-button><el-button size="small" link @click="editingLocation = false">取消</el-button></template>
            </el-descriptions-item>
            <el-descriptions-item label="标签">
              <template v-if="!editingTags">
                <el-tag v-for="tag in detailDevice.tags" :key="tag" size="small" style="margin:2px">{{ tag }}</el-tag><span v-if="!detailDevice.tags.length">-</span>
                <el-button size="small" link @click="editingTags = true; editTagsInput = detailDevice!.tags.join(', ')">编辑</el-button>
              </template>
              <template v-else><el-input v-model="editTagsInput" size="small" style="width:200px" placeholder="逗号分隔" /><el-button size="small" type="primary" link @click="saveDeviceField('tags')">保存</el-button><el-button size="small" link @click="editingTags = false">取消</el-button></template>
            </el-descriptions-item>
            <el-descriptions-item label="WiFi信号">{{ detailDevice.wifiRssi }} dBm ({{ rssiLevel(detailDevice.wifiRssi).label }})</el-descriptions-item>
            <el-descriptions-item label="剩余堆内存">{{ (detailDevice.freeHeap / 1024).toFixed(1) }} KB</el-descriptions-item>
            <el-descriptions-item label="运行时间">{{ formatUptime(detailDevice.uptime) }}</el-descriptions-item>
            <el-descriptions-item label="通道数">{{ detailDevice.channels.length }}</el-descriptions-item>
            <el-descriptions-item label="创建时间">{{ new Date(detailDevice.createdAt).toLocaleString('zh-CN') }}</el-descriptions-item>
            <el-descriptions-item label="更新时间">{{ new Date(detailDevice.updatedAt).toLocaleString('zh-CN') }}</el-descriptions-item>
            <el-descriptions-item label="AP 热点" :span="2">
              <el-switch v-model="detailDevice.apHidden" active-text="WiFi连接后隐藏" inactive-text="始终开启" @change="toggleApHidden" />
              <div style="font-size:12px;color:#95a5a6;margin-top:4px">隐藏 AP 可减少 WiFi 干扰，需重新生成 YAML 并烧录固件生效</div>
            </el-descriptions-item>
          </el-descriptions>
        </el-tab-pane>
        <el-tab-pane label="通道配置" name="channels">
          <div style="display:flex;gap:8px;margin-bottom:12px">
            <el-select placeholder="应用预设..." style="width:200px" size="small" @change="(val: string) => applyPresetToDetail(val)">
              <el-option v-for="p in presets" :key="p.id" :label="p.name" :value="p.id" />
            </el-select>
            <el-button type="primary" size="small" @click="saveDetailChannels">保存配置</el-button>
          </div>
          <el-table :data="detailChannels" stripe max-height="380" style="width:100%">
            <el-table-column label="#" width="50" align="center"><template #default="{ row }">{{ row.index }}</template></el-table-column>
            <el-table-column label="标签" min-width="120"><template #default="{ row }"><el-input v-model="row.label" size="small" /></template></el-table-column>
            <el-table-column label="回路类型" width="160"><template #default="{ row }"><el-select v-model="row.circuitType" size="small"><el-option v-for="c in circuitOptions" :key="c.value" :label="c.label" :value="c.value" /></el-select></template></el-table-column>
            <el-table-column label="额定功率(W)" width="120"><template #default="{ row }"><el-input-number v-model="row.ratedPower" :min="0" :step="100" size="small" controls-position="right" /></template></el-table-column>
            <el-table-column label="CT变比" width="140"><template #default="{ row }"><el-select v-model="row.ctRatio" size="small"><el-option v-for="ct in CT_RATIO_OPTIONS" :key="ct.value" :label="ct.label" :value="ct.value" /></el-select></template></el-table-column>
            <el-table-column label="相位" width="100"><template #default="{ row }"><el-select v-model="row.phase" size="small"><el-option v-for="p in phaseOptions" :key="p.value" :label="p.label" :value="p.value" /></el-select></template></el-table-column>
            <el-table-column label="启用" width="70" align="center"><template #default="{ row }"><el-switch v-model="row.enabled" size="small" /></template></el-table-column>
            <el-table-column label="位置" min-width="100"><template #default="{ row }"><el-input v-model="row.location" size="small" /></template></el-table-column>
          </el-table>
        </el-tab-pane>
        <el-tab-pane label="接入指南" name="guide">
          <el-timeline>
            <el-timeline-item timestamp="第一步" placement="top" color="#3498DB">
              <div style="font-weight:600;margin-bottom:4px">硬件准备</div>
              <div style="font-size:13px;color:#7f8c8d">将 ESP32 开发板通过 SPI 总线连接 ATM90E32AS 计量芯片。接线：MOSI→GPIO23, MISO→GPIO19, CLK→GPIO18, CS→GPIO5/4。每颗芯片3路CT，主板2颗共6通道。确保CT变比匹配。</div>
            </el-timeline-item>
            <el-timeline-item timestamp="第二步" placement="top" color="#2ECC71">
              <div style="font-weight:600;margin-bottom:4px">固件编译</div>
              <div style="font-size:13px;color:#7f8c8d;margin-bottom:8px">使用 ESPHome 编译固件，生成 YAML 配置后通过 USB 或 OTA 烧录到 ESP32。</div>
              <el-button size="small" type="primary" @click="loadEsphomeYaml">生成 ESPHome YAML</el-button>
              <pre v-if="esphomeYaml" class="yaml-block">{{ esphomeYaml }}</pre>
            </el-timeline-item>
            <el-timeline-item timestamp="第三步" placement="top" color="#F39C12">
              <div style="font-weight:600;margin-bottom:4px">WiFi 接入</div>
              <div style="font-size:13px;color:#7f8c8d">设备上电后自动连接 WiFi，获取 IP 并启动 ESPHome Native API (TCP:6053)。</div>
            </el-timeline-item>
            <el-timeline-item timestamp="第四步" placement="top" color="#9B59B6">
              <div style="font-weight:600;margin-bottom:4px">心跳注册</div>
              <div style="font-size:13px;color:#7f8c8d">设备定期 POST /api/devices/heartbeat 发送心跳，含 MAC、IP、固件版本、WiFi信号等。后端自动注册或更新状态。</div>
            </el-timeline-item>
            <el-timeline-item timestamp="第五步" placement="top" color="#E74C3C">
              <div style="font-weight:600;margin-bottom:4px">数据上报</div>
              <div style="font-size:13px;color:#7f8c8d">数据流：ESP32 → ESPHome/MQTT → Home Assistant → InfluxDB → Fastify 后端 → WebSocket → Vue 前端。</div>
            </el-timeline-item>
          </el-timeline>
          <el-divider />
          <div class="section-title">支持的接入协议</div>
          <div class="info-grid">
            <template v-for="(info, key) in PROTOCOL_INFO" :key="key">
              <span class="info-label">{{ info.name }}</span>
              <span class="info-value" style="text-align:left">{{ info.description }} (端口: {{ info.port }})</span>
            </template>
          </div>
        </el-tab-pane>
      </el-tabs>
    </el-dialog>

    <!-- Create Network Dialog -->
    <el-dialog v-model="addNetworkVisible" title="新建网络分组" width="500px">
      <el-form label-width="90px">
        <el-form-item label="分组名称" required><el-input v-model="newNetwork.name" placeholder="如：A栋、1号楼1层" /></el-form-item>
        <el-form-item label="层级类型">
          <el-select v-model="newNetwork.level" style="width:100%">
            <el-option value="area" label="区域" /><el-option value="building" label="楼栋" />
            <el-option value="floor" label="楼层" /><el-option value="room" label="房间" />
            <el-option value="custom" label="自定义" />
          </el-select>
        </el-form-item>
        <el-form-item label="父分组">
          <el-select v-model="newNetwork.parentId" style="width:100%" clearable placeholder="无 (顶层)">
            <el-option v-for="n in networks" :key="n.id" :label="n.name" :value="n.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="描述"><el-input v-model="newNetwork.description" type="textarea" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="addNetworkVisible = false">取消</el-button>
        <el-button type="primary" @click="createNetwork">创建</el-button>
      </template>
    </el-dialog>

    <!-- Move Device to Network Dialog -->
    <el-dialog v-model="moveDeviceVisible" title="分配设备到网络分组" width="440px">
      <p style="margin-bottom:12px">选择目标网络分组：</p>
      <el-select v-model="moveTargetGroupId" placeholder="选择分组" style="width:100%">
        <el-option v-for="n in networks" :key="n.id" :label="n.name" :value="n.id" />
      </el-select>
      <template #footer>
        <el-button @click="moveDeviceVisible = false">取消</el-button>
        <el-button type="primary" @click="confirmMoveDevice">确认</el-button>
      </template>
    </el-dialog>

    <!-- Edit Network Dialog -->
    <el-dialog v-model="editNetworkVisible" title="编辑网络分组" width="500px">
      <el-form label-width="90px">
        <el-form-item label="分组名称" required><el-input v-model="editNetwork.name" placeholder="分组名称" /></el-form-item>
        <el-form-item label="层级类型">
          <el-select v-model="editNetwork.level" style="width:100%">
            <el-option value="area" label="区域" /><el-option value="building" label="楼栋" />
            <el-option value="floor" label="楼层" /><el-option value="room" label="房间" />
            <el-option value="custom" label="自定义" />
          </el-select>
        </el-form-item>
        <el-form-item label="父分组">
          <el-select v-model="editNetwork.parentId" style="width:100%" clearable placeholder="无 (顶层)">
            <el-option v-for="n in networks.filter((n: any) => n.id !== editNetwork.id)" :key="n.id" :label="n.name" :value="n.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="描述"><el-input v-model="editNetwork.description" type="textarea" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editNetworkVisible = false">取消</el-button>
        <el-button type="primary" @click="saveEditNetwork">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.preset-card-sm { display: flex; align-items: center; gap: 12px; padding: 12px; border: 1px solid var(--cem-border, #e8ecf1); border-radius: 8px; cursor: pointer; transition: all 0.2s; }
.preset-card-sm:hover { border-color: #409eff; background: #f0f7ff; }
.preset-icon-sm { font-size: 28px; }
.dev-status-dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; box-shadow: 0 0 6px currentColor; }
.yaml-block { background: #1e1e2e; color: #cdd6f4; padding: 14px; border-radius: 8px; font-size: 12px; font-family: 'Fira Code','Consolas',monospace; overflow-x: auto; margin-top: 10px; max-height: 300px; white-space: pre-wrap; word-break: break-all; }
.arch-flow { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; justify-content: center; padding: 16px 0; }
.arch-node { padding: 8px 14px; border-radius: 8px; font-size: 12px; font-weight: 600; text-align: center; white-space: nowrap; }
.arch-arrow { font-size: 11px; color: #7f8c8d; }
.arch-arrow::before { content: '→ '; }
.arch-arrow::after { content: ' →'; }
.arch-hw { background: #e8f8f0; color: #27ae60; border: 1px solid #27ae60; }
.arch-proto { background: #fef5e7; color: #f39c12; border: 1px solid #f39c12; }
.arch-ha { background: #eaf2fb; color: #3498db; border: 1px solid #3498db; }
.arch-db { background: #f4ecf7; color: #9b59b6; border: 1px solid #9b59b6; }
.arch-be { background: #fdedec; color: #e74c3c; border: 1px solid #e74c3c; }
.arch-fe { background: #ebf5fb; color: #2980b9; border: 1px solid #2980b9; }
:deep(.unconfigured-row) { background: #fffbe6 !important; }
:deep(.unconfigured-row:hover > td) { background: #fff8d6 !important; }
.network-tree { display: flex; flex-direction: column; gap: 8px; }
.net-node { border: 1px solid var(--cem-border, #e8ecf1); border-radius: 8px; overflow: hidden; }
.net-root { border-left: 4px solid #E74C3C; }
.net-child { border-left: 4px solid #3498DB; margin-left: 24px; }
.net-grandchild { border-left: 4px solid #2ECC71; margin-left: 24px; }
.net-header { display: flex; align-items: center; gap: 8px; padding: 10px 14px; }
.net-icon { font-size: 18px; }
.net-name { font-weight: 700; font-size: 14px; }
.net-stat { font-size: 12px; color: #7f8c8d; }
.net-children { padding: 0 0 8px; }

@media (max-width: 768px) {
  .arch-flow { flex-direction: column; gap: 4px; }
  .arch-node { font-size: 11px; padding: 6px 10px; }
  .net-header { flex-wrap: wrap; gap: 6px; padding: 8px 10px; }
  .net-child { margin-left: 12px; }
  .yaml-block { font-size: 11px; padding: 10px; max-height: 200px; }
}
</style>
