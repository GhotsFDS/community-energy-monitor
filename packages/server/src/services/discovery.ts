import net from 'node:net'
import os from 'node:os'
import { execSync } from 'node:child_process'
import type { DeviceService } from './device.js'
import type { DiscoveredDevice, ScanStatus } from '@cem/shared'
import { fetchEsphomeSSE, parsePingEvent, parseSensorStates } from '../utils/esphome-sse.js'

/** 网络发现服务 — 扫描子网内的 ESPHome 设备 */
export class DiscoveryService {
  private status: ScanStatus = {
    scanning: false,
    progress: 0,
    found: [],
    scannedCount: 0,
    totalCount: 0,
    startedAt: null,
    error: null,
  }
  private cancelled = false

  constructor(private deviceSvc: DeviceService) {}

  getStatus(): ScanStatus {
    return { ...this.status, found: [...this.status.found] }
  }

  cancelScan() {
    this.cancelled = true
  }

  /** 启动子网扫描 */
  async startScan(subnet?: string): Promise<void> {
    if (this.status.scanning) return

    this.cancelled = false
    this.status = {
      scanning: true,
      progress: 0,
      found: [],
      scannedCount: 0,
      totalCount: 254,
      startedAt: new Date().toISOString(),
      error: null,
    }

    try {
      const prefix = subnet || this.detectSubnet()
      if (!prefix) {
        this.status.error = '无法检测本机子网'
        this.status.scanning = false
        return
      }
      console.log(`[Discovery] 开始扫描子网 ${prefix}.0/24`)

      // 生成所有 IP (1-254)
      const ips = Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`)
      this.status.totalCount = ips.length

      // 阶段 1: 并发 TCP 探测 80 端口
      const BATCH = 50
      const openPorts: string[] = []

      for (let i = 0; i < ips.length; i += BATCH) {
        if (this.cancelled) break
        const batch = ips.slice(i, i + BATCH)
        const results = await Promise.allSettled(
          batch.map(ip => this.probePort(ip, 80, 800))
        )
        results.forEach((r, j) => {
          if (r.status === 'fulfilled' && r.value) openPorts.push(batch[j])
        })
        this.status.scannedCount = Math.min(i + BATCH, ips.length)
        this.status.progress = Math.round((this.status.scannedCount / ips.length) * 60)
      }

      if (this.cancelled) {
        this.status.scanning = false
        console.log('[Discovery] 扫描已取消')
        return
      }

      console.log(`[Discovery] ${openPorts.length} 个 IP 的 80 端口开放`)

      // 阶段 2: 逐个验证是否为 ESPHome 设备
      const esphomeIps: string[] = []
      for (let i = 0; i < openPorts.length; i++) {
        if (this.cancelled) break
        const ip = openPorts[i]
        if (await this.isEsphomeDevice(ip)) {
          esphomeIps.push(ip)
        }
        this.status.progress = 60 + Math.round(((i + 1) / openPorts.length) * 20)
      }

      console.log(`[Discovery] ${esphomeIps.length} 个 ESPHome 设备`)

      // 阶段 3: 获取设备详情
      for (let i = 0; i < esphomeIps.length; i++) {
        if (this.cancelled) break
        const ip = esphomeIps[i]
        const device = await this.probeDevice(ip)
        if (device) this.status.found.push(device)
        this.status.progress = 80 + Math.round(((i + 1) / esphomeIps.length) * 20)
      }

      this.status.progress = 100
      console.log(`[Discovery] 扫描完成，发现 ${this.status.found.length} 个设备`)
    } catch (e: any) {
      this.status.error = e.message
      console.error('[Discovery] 扫描出错:', e)
    } finally {
      this.status.scanning = false
    }
  }

  /** 检测本机子网前缀 (如 "192.168.5") */
  private detectSubnet(): string | null {
    const interfaces = os.networkInterfaces()
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal && iface.netmask === '255.255.255.0') {
          const parts = iface.address.split('.')
          return `${parts[0]}.${parts[1]}.${parts[2]}`
        }
      }
    }
    // 兜底: 找第一个非内部 IPv4
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          const parts = iface.address.split('.')
          return `${parts[0]}.${parts[1]}.${parts[2]}`
        }
      }
    }
    return null
  }

  /** TCP 端口探测 */
  private probePort(ip: string, port: number, timeoutMs: number): Promise<boolean> {
    return new Promise(resolve => {
      const socket = new net.Socket()
      socket.setTimeout(timeoutMs)
      socket.once('connect', () => { socket.destroy(); resolve(true) })
      socket.once('timeout', () => { socket.destroy(); resolve(false) })
      socket.once('error', () => { socket.destroy(); resolve(false) })
      socket.connect(port, ip)
    })
  }

  /** 检查 HTTP 服务是否为 ESPHome */
  private async isEsphomeDevice(ip: string): Promise<boolean> {
    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 2000)
      const res = await fetch(`http://${ip}/`, { signal: controller.signal })
      clearTimeout(timeout)
      if (!res.ok) return false
      const html = await res.text()
      return html.includes('<esp-app>') || html.includes('esphome.io')
    } catch {
      return false
    }
  }

  /** 获取 ESPHome 设备详细信息 */
  private async probeDevice(ip: string): Promise<DiscoveredDevice | null> {
    const raw = await fetchEsphomeSSE(ip, 5000)
    if (!raw) return null

    const ping = parsePingEvent(raw)
    const sensors = parseSensorStates(raw)

    // 从 ARP 表获取 MAC
    const mac = this.getMacFromArp(ip)

    // 计算通道数 — 统计不重复的 CT 编号
    const ctIndices = new Set<string>()
    for (const [, v] of sensors) {
      const m = v.name.match(/^ct(\d+)\s+(amps|watts)$/i)
      if (m) ctIndices.add(m[1])
    }
    const channelCount = ctIndices.size

    // 检查是否已注册
    const existingDevices = this.deviceSvc.list()
    const alreadyRegistered = mac
      ? existingDevices.some(d => d.mac.toLowerCase() === mac.toLowerCase())
      : existingDevices.some(d => d.ip === ip)

    return {
      ip,
      mac: mac || '未知',
      title: ping?.title || `ESPHome (${ip})`,
      deviceId: ping?.deviceId || `esphome-${ip.split('.').pop()}`,
      uptime: Math.round(ping?.uptime || 0),
      channels: Math.round(channelCount),
      alreadyRegistered,
    }
  }

  /** 从 ARP 表获取 MAC 地址 */
  private getMacFromArp(ip: string): string | null {
    try {
      const output = execSync(`ip neigh show ${ip}`, { encoding: 'utf-8', timeout: 2000 })
      // 输出格式: 192.168.5.216 dev eth0 lladdr b4:bf:e9:10:68:60 REACHABLE
      const match = output.match(/lladdr\s+([0-9a-fA-F:]{17})/)
      return match ? match[1].toUpperCase() : null
    } catch {
      return null
    }
  }
}
