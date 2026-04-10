import type { DeviceHeartbeat, DeviceModel } from '@cem/shared'

/** ESPHome ping 事件信息 */
export interface EsphomePingInfo {
  title: string
  deviceId: string
  uptime: number
}

/**
 * 连接 ESPHome 设备的 /events SSE 端点, 读取初始状态快照.
 * 返回原始 SSE 文本, 失败返回 null.
 */
export async function fetchEsphomeSSE(ip: string, timeoutMs = 5000): Promise<string | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const res = await fetch(`http://${ip}/events`, { signal: controller.signal })
    if (!res.ok || !res.body) return null

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    const startTime = Date.now()

    while (Date.now() - startTime < 2000) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const stateCount = (buffer.match(/event: state/g) || []).length
      if (stateCount >= 25) break  // 确保读取所有 CT 通道数据
    }

    reader.cancel().catch(() => {})
    return buffer
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

/** 从 SSE 原始数据中解析 ping 事件 */
export function parsePingEvent(raw: string): EsphomePingInfo | null {
  const events = raw.split(/\r?\n\r?\n/)
  for (const evt of events) {
    if (!evt.includes('event: ping')) continue
    try {
      const dataLine = evt.split(/\r?\n/).find(l => l.startsWith('data: '))
      if (!dataLine) continue
      const ping = JSON.parse(dataLine.slice(6))
      return {
        title: ping.title || '',
        deviceId: (ping.title || '').toLowerCase().replace(/\s+/g, '-'),
        uptime: ping.uptime || 0,
      }
    } catch { /* ignore */ }
  }
  return null
}

/** 从 SSE 原始数据中解析所有 sensor state 事件 */
export function parseSensorStates(raw: string): Map<string, { value: number; name: string }> {
  const sensorMap = new Map<string, { value: number; name: string }>()
  const events = raw.split(/\r?\n\r?\n/).filter(e => e.includes('event: state'))

  for (const evt of events) {
    try {
      const dataLine = evt.split(/\r?\n/).find(l => l.startsWith('data: '))
      if (!dataLine) continue
      const state = JSON.parse(dataLine.slice(6))
      if (state.domain === 'sensor' && typeof state.value === 'number') {
        sensorMap.set(state.id, { value: state.value, name: state.name })
      }
    } catch { /* ignore */ }
  }
  return sensorMap
}

/** 将 SSE 原始数据转换为 DeviceHeartbeat */
export function buildHeartbeatFromSSE(raw: string, ip: string, mac: string, model: DeviceModel): DeviceHeartbeat | null {
  const ping = parsePingEvent(raw)
  const sensorMap = parseSensorStates(raw)

  let deviceId = ping?.deviceId || ''
  let uptime = ping?.uptime || 0

  if (!deviceId && sensorMap.size === 0) return null

  const findByName = (test: (name: string) => boolean) =>
    [...sensorMap.entries()].find(([, v]) => test(v.name.toLowerCase()))

  // WiFi RSSI (dBm, 非百分比)
  const wifiEntry = findByName(n => n.includes('wifi') && !n.includes('%'))
  const wifiRssi = wifiEntry ? wifiEntry[1].value : 0

  // Free Heap
  const heapEntry = findByName(n => n.includes('heap'))
  const freeHeap = heapEntry ? heapEntry[1].value : 0

  // Uptime
  const uptimeEntry = findByName(n => n === 'uptime')
  if (uptimeEntry) uptime = uptimeEntry[1].value

  // 电压
  const voltageEntry = findByName(n => n.includes('voltage'))
  const voltage = voltageEntry ? voltageEntry[1].value : 0

  // 频率
  const freqEntry = findByName(n => n.includes('frequency'))
  const frequency = freqEntry ? freqEntry[1].value : 0

  // 通道数据 — 自动识别 SSE 中所有 CTx Amps/Watts 传感器
  const channels: DeviceHeartbeat['channels'] = []
  const ctIndices = new Set<number>()
  for (const [, v] of sensorMap) {
    const m = v.name.match(/^ct(\d+)\s+(amps|watts)$/i)
    if (m) ctIndices.add(parseInt(m[1]))
  }
  for (const i of [...ctIndices].sort((a, b) => a - b)) {
    const wattsEntry = findByName(n => n === `ct${i} watts`)
    const ampsEntry = findByName(n => n === `ct${i} amps`)
    const pfEntry = findByName(n => n === `ct${i} pf`)

    channels.push({
      index: i - 1,
      power: wattsEntry ? Math.abs(wattsEntry[1].value) : 0,
      current: ampsEntry ? ampsEntry[1].value : 0,
      pf: pfEntry ? pfEntry[1].value : 1,
      energy: 0,
    })
  }

  // 芯片温度
  const chips: { id: number; csPin: number; channels: number; temperature: number }[] = []
  const tempEntries = [...sensorMap.entries()].filter(([, v]) =>
    v.name.toLowerCase().includes('chip temp')
  )
  tempEntries.forEach((entry, idx) => {
    chips.push({ id: idx + 1, csPin: 0, channels: 3, temperature: entry[1].value })
  })

  return {
    deviceId: deviceId || `esphome-${mac.replace(/:/g, '').slice(-6)}`,
    mac,
    ip,
    firmware: 'esphome',
    board: 'esp32dev',
    model,
    uptime: Math.round(uptime),
    freeHeap: Math.round(freeHeap),
    wifiRssi: Math.round(wifiRssi),
    chips,
    voltage,
    frequency,
    channels,
  }
}
