import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DeviceInfo, DeviceHeartbeat, DeviceChannel, DeviceModel, DevicePreset, ChannelRegistryEntry } from '@cem/shared'
import { DEVICE_PRESETS, CHANNEL_COLORS } from '@cem/shared'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_FILE = path.resolve(__dirname, '../../../data/devices.json')

/** 模拟演示设备的固定 ID */
export const DEMO_DEVICE_ID = 'dev_000000000001'
const DEMO_MAC = '00:00:00:00:00:01'

/** 设备管理服务 — JSON 文件持久化 */
export class DeviceService {
  private devices: Map<string, DeviceInfo> = new Map()
  private offlineTimers: Map<string, ReturnType<typeof setTimeout>> = new Map()
  private readonly OFFLINE_TIMEOUT = 30_000  // 30s 无心跳判定离线

  constructor() {
    this.load()
    // 首次启动 — 自动创建模拟演示设备
    if (this.devices.size === 0) this.seedDemoDevice()
  }

  // ==================== 持久化 ====================

  private load() {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'))
        for (const d of raw) {
          d.status = 'offline'  // 启动时全部标记为离线，等心跳更新
          if (d.configured === undefined) d.configured = true  // 向下兼容旧数据
          if (d.networkGroupId === undefined) d.networkGroupId = null
          this.devices.set(d.id, d)
        }
        console.log(`[DeviceService] 已加载 ${this.devices.size} 个设备`)
      }
    } catch (e) {
      console.error('[DeviceService] 加载设备数据失败:', e)
    }
  }

  private save() {
    try {
      const dir = path.dirname(DATA_FILE)
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
      const data = JSON.stringify([...this.devices.values()], null, 2)
      fs.writeFileSync(DATA_FILE, data, 'utf-8')
    } catch (e) {
      console.error('[DeviceService] 保存设备数据失败:', e)
    }
  }

  // ==================== 设备心跳 ====================

  /** 处理设备心跳上报 */
  handleHeartbeat(hb: DeviceHeartbeat): { isNew: boolean; device: DeviceInfo } {
    const id = this.macToId(hb.mac)
    let device = this.devices.get(id)
    const isNew = !device

    if (isNew) {
      // 新设备 — 自动注册为未知设备，等待用户在 Web UI 配置
      const macSuffix = hb.mac.replace(/:/g, '').slice(-4).toUpperCase()
      device = {
        id,
        deviceId: hb.deviceId,
        name: `未知设备 (${macSuffix})`,
        mac: hb.mac,
        ip: hb.ip,
        model: hb.model,
        firmware: hb.firmware,
        board: hb.board,
        status: 'pending',
        lastSeen: new Date().toISOString(),
        wifiRssi: hb.wifiRssi,
        freeHeap: hb.freeHeap,
        uptime: hb.uptime,
        location: '',
        tags: [],
        networkGroupId: null,
        channels: hb.channels.map((c, i) => ({
          index: i,
          label: `未知设备-通道${i + 1}`,
          circuitType: 'other' as const,
          ratedPower: 1000,
          ctRatio: 100,
          phase: 'single' as const,
          enabled: true,
          location: '',
        })),
        configured: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      this.devices.set(id, device)
      console.log(`[DeviceService] 新设备注册: ${hb.deviceId} (${hb.mac})`)
    } else {
      // 已知设备 — 仅更新运行时信息，不覆盖用户配置
      device!.ip = hb.ip
      device!.firmware = hb.firmware
      device!.wifiRssi = hb.wifiRssi
      device!.freeHeap = hb.freeHeap
      device!.uptime = hb.uptime
      device!.lastSeen = new Date().toISOString()
      device!.status = 'online'
      device!.updatedAt = new Date().toISOString()

      // 通道数变化时自动扩展/收缩（根据实际上报的通道数）
      if (hb.channels.length > 0 && hb.channels.length !== device!.channels.length) {
        const oldChannels = device!.channels
        device!.channels = hb.channels.map((c, i) => {
          const existing = oldChannels[i]
          return existing || {
            index: i,
            label: `通道${i + 1}`,
            circuitType: 'other' as const,
            ratedPower: 1000,
            ctRatio: 100,
            phase: 'single' as const,
            enabled: true,
            location: '',
          }
        })
        console.log(`[DeviceService] 设备通道数更新: ${device!.name} ${oldChannels.length} → ${device!.channels.length}`)
      }
    }

    // 重置离线定时器
    this.resetOfflineTimer(id)
    this.save()

    return { isNew, device: device! }
  }

  private resetOfflineTimer(id: string) {
    const existing = this.offlineTimers.get(id)
    if (existing) clearTimeout(existing)

    this.offlineTimers.set(id, setTimeout(() => {
      const dev = this.devices.get(id)
      if (dev && dev.status === 'online') {
        dev.status = 'offline'
        dev.updatedAt = new Date().toISOString()
        this.save()
        console.log(`[DeviceService] 设备离线: ${dev.name} (${dev.mac})`)
      }
    }, this.OFFLINE_TIMEOUT))
  }

  // ==================== CRUD ====================

  list(): DeviceInfo[] {
    return [...this.devices.values()].sort((a, b) =>
      new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    )
  }

  get(id: string): DeviceInfo | undefined {
    return this.devices.get(id)
  }

  /** 手动添加设备 (无需心跳) */
  create(data: {
    deviceId: string
    name: string
    mac: string
    ip: string
    model: DeviceModel
    location?: string
    tags?: string[]
    channels?: DeviceChannel[]
  }): DeviceInfo {
    const id = this.macToId(data.mac)
    if (this.devices.has(id)) throw new Error('设备已存在')

    const device: DeviceInfo = {
      id,
      deviceId: data.deviceId,
      name: data.name,
      mac: data.mac.toUpperCase(),
      ip: data.ip,
      model: data.model,
      firmware: 'unknown',
      board: 'esp32dev',
      status: 'offline',
      lastSeen: new Date().toISOString(),
      wifiRssi: 0,
      freeHeap: 0,
      uptime: 0,
      location: data.location || '',
      tags: data.tags || [],
      networkGroupId: null,
      channels: data.channels || [],
      configured: true,   // 手动添加的设备视为已配置
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    this.devices.set(id, device)
    this.save()
    return device
  }

  /** 更新设备信息 (名称、位置、标签等) */
  update(id: string, data: Partial<Pick<DeviceInfo, 'name' | 'location' | 'tags' | 'model' | 'apHidden'>>): DeviceInfo | null {
    const device = this.devices.get(id)
    if (!device) return null

    if (data.name !== undefined) device.name = data.name
    if (data.location !== undefined) device.location = data.location
    if (data.tags !== undefined) device.tags = data.tags
    if (data.model !== undefined) device.model = data.model
    if (data.apHidden !== undefined) device.apHidden = data.apHidden
    device.configured = true     // 用户编辑即视为已配置
    device.updatedAt = new Date().toISOString()

    this.save()
    return device
  }

  /** 更新设备通道配置 */
  updateChannels(id: string, channels: DeviceChannel[]): DeviceInfo | null {
    const device = this.devices.get(id)
    if (!device) return null

    device.channels = channels
    device.configured = true     // 配置通道即视为已配置
    device.status = device.status === 'pending' ? 'offline' : device.status
    device.updatedAt = new Date().toISOString()

    this.save()
    return device
  }

  /** 应用预设方案到设备 */
  applyPreset(id: string, presetId: string): DeviceInfo | null {
    const device = this.devices.get(id)
    if (!device) return null

    const preset = DEVICE_PRESETS.find(p => p.id === presetId)
    if (!preset) return null

    device.model = preset.model
    device.channels = preset.channels.map((ch, i) => ({ ...ch, index: i }))
    device.configured = true     // 应用预设即视为已配置
    device.status = device.status === 'pending' ? 'offline' : device.status
    device.updatedAt = new Date().toISOString()

    this.save()
    console.log(`[DeviceService] 已应用预设 "${preset.name}" 到设备 ${device.name}`)
    return device
  }

  delete(id: string): boolean {
    const deleted = this.devices.delete(id)
    const timer = this.offlineTimers.get(id)
    if (timer) { clearTimeout(timer); this.offlineTimers.delete(id) }
    if (deleted) this.save()
    return deleted
  }

  // ==================== 演示设备初始化 ====================

  /** 首次启动时自动创建模拟演示设备 */
  private seedDemoDevice() {
    const preset = DEVICE_PRESETS.find(p => p.id === 'community_standard')!
    const device: DeviceInfo = {
      id: DEMO_DEVICE_ID,
      deviceId: 'cem-simulator',
      name: '模拟演示设备',
      mac: DEMO_MAC,
      ip: '127.0.0.1',
      model: preset.model,
      firmware: 'simulated',
      board: 'virtual',
      status: 'online',
      lastSeen: new Date().toISOString(),
      wifiRssi: -30,
      freeHeap: 200000,
      uptime: 0,
      location: '本机模拟',
      tags: ['模拟', '演示'],
      networkGroupId: null,
      channels: preset.channels.map((ch, i) => ({ ...ch, index: i })),
      configured: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    this.devices.set(DEMO_DEVICE_ID, device)
    this.save()
    console.log('[DeviceService] 已创建模拟演示设备 (小型社区标准版, 6通道)')
  }

  /** 判断是否为演示设备 */
  isDemoDevice(id: string): boolean {
    return id === DEMO_DEVICE_ID
  }

  // ==================== 查询 ====================

  /** 获取通道注册表 — 仅已配置设备的活跃通道,带颜色分配 */
  getChannelRegistry(): ChannelRegistryEntry[] {
    const entries: ChannelRegistryEntry[] = []
    let colorIdx = 0
    for (const dev of this.devices.values()) {
      if (!dev.configured) continue   // 未配置设备不出现在数据视图
      for (const ch of dev.channels) {
        if (ch.enabled) {
          entries.push({
            id: `${dev.deviceId}:${ch.index}`,
            deviceId: dev.id,
            deviceName: dev.name,
            index: ch.index,
            label: ch.label,
            color: CHANNEL_COLORS[colorIdx % CHANNEL_COLORS.length] as string,
            circuitType: ch.circuitType,
            ratedPower: ch.ratedPower,
            ctRatio: ch.ctRatio,
            enabled: ch.enabled,
          })
          colorIdx++
        }
      }
    }
    return entries
  }

  /** 获取所有活跃通道名 (用于替代硬编码 CHANNEL_NAMES) */
  getActiveChannelNames(): string[] {
    return this.getChannelRegistry().map(e => e.label)
  }

  /** 获取活跃通道额定功率 */
  getActiveChannelRatedPowers(): number[] {
    return this.getChannelRegistry().map(e => e.ratedPower)
  }

  /** 获取模拟器所需的设备+通道分组配置 (仅已配置设备) */
  getSimulatorConfig(): { deviceId: string; deviceName: string; channels: { name: string; ratedPower: number }[] }[] {
    const result: { deviceId: string; deviceName: string; channels: { name: string; ratedPower: number }[] }[] = []
    for (const dev of this.devices.values()) {
      if (!dev.configured) continue
      const channels = dev.channels.filter(ch => ch.enabled).map(ch => ({
        name: ch.label,
        ratedPower: ch.ratedPower,
      }))
      if (channels.length > 0) {
        result.push({ deviceId: dev.id, deviceName: dev.name, channels })
      }
    }
    return result
  }

  /** 统计信息 */
  stats() {
    const all = [...this.devices.values()]
    return {
      total: all.length,
      online: all.filter(d => d.status === 'online').length,
      offline: all.filter(d => d.status === 'offline').length,
      pending: all.filter(d => d.status === 'pending').length,
      unconfigured: all.filter(d => !d.configured).length,
      totalChannels: all.reduce((s, d) => s + (d.configured ? d.channels.filter(c => c.enabled).length : 0), 0),
    }
  }

  /** 生成 ESPHome YAML 配置片段 */
  generateEsphomeYaml(id: string): string | null {
    const device = this.devices.get(id)
    if (!device) return null

    const lines: string[] = [
      `# ESPHome 配置 — ${device.name}`,
      `# 设备 MAC: ${device.mac}`,
      `# 生成时间: ${new Date().toISOString()}`,
      '',
      'esphome:',
      `  name: ${device.deviceId}`,
      '  friendly_name: ' + device.name,
      '',
      'esp32:',
      '  board: esp32dev',
      '',
      'wifi:',
      '  ssid: !secret wifi_ssid',
      '  password: !secret wifi_password',
      '  ap:',
      `    ssid: "${device.name} AP"`,
      ...(device.apHidden ? ['    ap_timeout: 0s  # STA 连接后自动关闭 AP'] : []),
      '',
      'captive_portal:',
      '',
      'web_server:',
      '  port: 80',
      '',
      'api:',
      '  password: !secret api_password',
      '',
      'spi:',
      '  clk_pin: 18',
      '  mosi_pin: 23',
      '  miso_pin: 19',
      '',
      '# HTTP 心跳上报',
      'interval:',
      '  - interval: 10s',
      '    then:',
      '      - http_request.post:',
      `          url: http://{SERVER_IP}:3000/api/devices/heartbeat`,
      '          json: |-',
      '            root["device_id"] = id(device_name).state;',
      '            root["mac"] = get_mac_address();',
      '',
      'sensor:',
    ]

    // 每2个通道一个芯片
    const chipPairs = Math.ceil(device.channels.length / 3)
    const csPins = [5, 4, 0, 16, 27, 17]
    let csIdx = 0

    for (let chip = 0; chip < chipPairs; chip++) {
      const csPin = csPins[csIdx++]
      lines.push(`  # ATM90E32AS 芯片${chip + 1} (CS=GPIO${csPin})`)

      for (let ct = 0; ct < 3; ct++) {
        const chIdx = chip * 3 + ct
        if (chIdx >= device.channels.length) break
        const ch = device.channels[chIdx]
        if (!ch.enabled) continue

        lines.push(
          `  - platform: atm90e32`,
          `    cs_pin: ${csPin}`,
          `    phase_${String.fromCharCode(97 + ct)}:`,
          `      current:`,
          `        name: "${ch.label}_电流"`,
          `        id: ch${chIdx}_current`,
          `      power:`,
          `        name: "${ch.label}_功率"`,
          `        id: ch${chIdx}_power`,
          `      gain_ct: ${ch.ctRatio * 100}`,
          `    line_frequency: 50Hz`,
          `    current_phases: 1`,
          `    gain_pga: 1X`,
          '',
        )
      }
    }

    return lines.join('\n')
  }

  // ==================== 工具 ====================

  private macToId(mac: string): string {
    return 'dev_' + mac.replace(/:/g, '').toLowerCase()
  }
}
