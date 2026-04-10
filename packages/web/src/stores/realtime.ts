import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { RealtimePayload, DeviceRealtimeData, AlarmRecord } from '@cem/shared'
import { reloadChannels } from '@/composables/useChannels'
import { isDemoMode } from '@/demo/index'
import { mockRealtimePayload, mockAlarmHistory } from '@/demo/mockData'

const MAX_HISTORY = 180

export const useRealtimeStore = defineStore('realtime', () => {
  const current = ref<RealtimePayload | null>(null)
  const powerHistory = ref<Record<string, number[]>>({})
  const timeHistory = ref<string[]>([])
  const currentHistory = ref<Record<string, number[]>>({})
  const pfHistory = ref<Record<string, number[]>>({})

  // 按设备存储电压/频率/温度历史
  const deviceVoltageHistory = ref<Record<string, number[]>>({})
  const deviceFrequencyHistory = ref<Record<string, number[]>>({})

  const alarms = ref<AlarmRecord[]>([])
  const wsConnected = ref(false)
  const dataSourceMode = ref('simulated')
  const updateCount = ref(0)
  const connectedAt = ref<number | null>(null)

  let ws: WebSocket | null = null
  let reconnectDelay = 1000          // 初始重连延迟 1s
  const MAX_RECONNECT_DELAY = 30000  // 最大 30s
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let demoTimer: ReturnType<typeof setInterval> | null = null
  let demoAlarmTimer: ReturnType<typeof setInterval> | null = null

  /** Process a realtime payload (shared by WS and demo mode) */
  function handleRealtimeData(data: RealtimePayload) {
    current.value = data
    updateCount.value++

    const ts = new Date(data.timestamp).toLocaleTimeString('zh-CN')
    timeHistory.value.push(ts)
    if (timeHistory.value.length > MAX_HISTORY) timeHistory.value.shift()

    for (const dev of data.devices) {
      if (!deviceVoltageHistory.value[dev.deviceId]) deviceVoltageHistory.value[dev.deviceId] = []
      deviceVoltageHistory.value[dev.deviceId].push(dev.voltage)
      if (deviceVoltageHistory.value[dev.deviceId].length > MAX_HISTORY)
        deviceVoltageHistory.value[dev.deviceId].shift()

      if (!deviceFrequencyHistory.value[dev.deviceId]) deviceFrequencyHistory.value[dev.deviceId] = []
      deviceFrequencyHistory.value[dev.deviceId].push(dev.frequency)
      if (deviceFrequencyHistory.value[dev.deviceId].length > MAX_HISTORY)
        deviceFrequencyHistory.value[dev.deviceId].shift()

      for (const ch of dev.channels) {
        if (!powerHistory.value[ch.name]) powerHistory.value[ch.name] = []
        powerHistory.value[ch.name].push(ch.power)
        if (powerHistory.value[ch.name].length > MAX_HISTORY)
          powerHistory.value[ch.name].shift()

        if (!currentHistory.value[ch.name]) currentHistory.value[ch.name] = []
        currentHistory.value[ch.name].push(ch.current)
        if (currentHistory.value[ch.name].length > MAX_HISTORY)
          currentHistory.value[ch.name].shift()

        if (!pfHistory.value[ch.name]) pfHistory.value[ch.name] = []
        pfHistory.value[ch.name].push(ch.pf)
        if (pfHistory.value[ch.name].length > MAX_HISTORY)
          pfHistory.value[ch.name].shift()
      }
    }
  }

  function connectDemo() {
    wsConnected.value = true
    dataSourceMode.value = 'influxdb'
    connectedAt.value = Date.now()
    alarms.value = mockAlarmHistory()

    // Generate initial realtime data immediately
    handleRealtimeData(mockRealtimePayload())

    // Then every 2 seconds
    demoTimer = setInterval(() => {
      handleRealtimeData(mockRealtimePayload())
    }, 2000)

    // No periodic alarms in demo — the 3 prebuilt records are enough
  }

  function connect() {
    if (isDemoMode()) {
      connectDemo()
      return
    }

    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const url = `${protocol}//${location.host}/ws/realtime`
    ws = new WebSocket(url)

    ws.onopen = () => {
      wsConnected.value = true
      connectedAt.value = Date.now()
      reconnectDelay = 1000  // 连接成功后重置延迟
    }
    ws.onclose = () => {
      wsConnected.value = false
      // 指数退避重连: 1s → 2s → 4s → 8s → ... → 30s
      reconnectTimer = setTimeout(connect, reconnectDelay)
      reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_DELAY)
    }
    ws.onerror = () => { ws?.close() }

    ws.onmessage = (event) => {
      let msg: any
      try { msg = JSON.parse(event.data) }
      catch { console.warn('[WS] 收到非法消息格式'); return }
      if (msg.type === 'realtime') {
        handleRealtimeData(msg.data)
      } else if (msg.type === 'alarm') {
        alarms.value.unshift(msg.data)
        if (alarms.value.length > 200) alarms.value.length = 200
      } else if (msg.type === 'connected') {
        dataSourceMode.value = msg.data.mode
        if (msg.data.channels) reloadChannels()
      }
    }
  }

  function disconnect() {
    if (demoTimer) { clearInterval(demoTimer); demoTimer = null }
    if (demoAlarmTimer) { clearInterval(demoAlarmTimer); demoAlarmTimer = null }
    ws?.close()
    ws = null
  }

  // ---- 便捷 computed ----

  /** 所有设备列表 */
  const deviceList = computed(() => current.value?.devices ?? [])

  /** 所有通道 (扁平) */
  const allChannels = computed(() =>
    current.value?.devices.flatMap(d => d.channels) ?? [])

  const totalPower = computed(() => current.value?.totalPower ?? 0)

  /** 第一个设备的电压 (兼容旧视图) */
  const voltage = computed(() => current.value?.devices[0]?.voltage ?? 220)
  const frequency = computed(() => current.value?.devices[0]?.frequency ?? 50)

  /** 第一个设备的电压历史 (兼容旧视图) */
  const voltageHistory = computed(() => {
    const ids = Object.keys(deviceVoltageHistory.value)
    return ids.length > 0 ? deviceVoltageHistory.value[ids[0]] : []
  })
  const frequencyHistory = computed(() => {
    const ids = Object.keys(deviceFrequencyHistory.value)
    return ids.length > 0 ? deviceFrequencyHistory.value[ids[0]] : []
  })

  const maxChannelPower = computed(() => {
    const channels = allChannels.value
    if (!channels.length) return { name: '-', power: 0 }
    return channels.reduce((max, ch) =>
      ch.power > max.power ? ch : max, { name: '-', power: 0 })
  })

  const avgPf = computed(() => {
    const active = allChannels.value.filter(c => c.pf > 0)
    return active.length ? +(active.reduce((s, c) => s + c.pf, 0) / active.length).toFixed(3) : 0
  })

  const loadRate = computed(() => {
    const rated = 8000
    return +((totalPower.value / rated) * 100).toFixed(1)
  })

  const uptime = computed(() => {
    if (!connectedAt.value) return '0s'
    const s = Math.floor((Date.now() - connectedAt.value) / 1000)
    if (s < 60) return `${s}s`
    if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
    return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
  })

  const voltageStats = computed(() => {
    const v = voltageHistory.value
    if (!v || v.length === 0) return { min: 0, max: 0, avg: 0, range: 0 }
    const min = Math.min(...v)
    const max = Math.max(...v)
    const avg = v.reduce((a, b) => a + b, 0) / v.length
    return { min: +min.toFixed(2), max: +max.toFixed(2), avg: +avg.toFixed(2), range: +(max - min).toFixed(2) }
  })

  return {
    current, powerHistory, timeHistory, deviceVoltageHistory, deviceFrequencyHistory,
    currentHistory, pfHistory,
    alarms, wsConnected, dataSourceMode, updateCount, connectedAt,
    connect, disconnect,
    // computed
    deviceList, allChannels,
    totalPower, voltage, frequency,
    voltageHistory, frequencyHistory,
    maxChannelPower, avgPf, loadRate, uptime, voltageStats,
  }
})
