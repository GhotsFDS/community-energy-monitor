import type { RealtimePayload, DeviceRealtimeData, HistoryData, DailyKwh, MonthlyStats } from '@cem/shared'
import { calcTieredCost } from '@cem/shared'
import type { DataSource } from './datasource.js'

/** 单设备通道配置 */
export interface SimChannelConfig {
  name: string
  ratedPower: number
}

/** 模拟器设备配置 — 从 DeviceService 获取 */
export interface SimDeviceConfig {
  deviceId: string
  deviceName: string
  channels: SimChannelConfig[]
}

/** 默认设备配置 (无设备注册表时的 fallback) */
const DEFAULT_DEVICES: SimDeviceConfig[] = [{
  deviceId: 'dev_000000000001',
  deviceName: '模拟演示设备',
  channels: [
    { name: '1号楼照明', ratedPower: 800 },
    { name: '1号楼插座', ratedPower: 1500 },
    { name: '2号楼照明', ratedPower: 200 },
    { name: '2号楼插座', ratedPower: 350 },
    { name: '公共区域照明', ratedPower: 2200 },
    { name: '电梯', ratedPower: 120 },
  ],
}]

export class SimulatedDataSource implements DataSource {
  private start = Date.now()
  private devices: SimDeviceConfig[]

  constructor(devices?: SimDeviceConfig[]) {
    this.devices = devices && devices.length > 0 ? devices : DEFAULT_DEVICES
  }

  /** 所有通道名 (扁平) */
  private get allChannelNames() { return this.devices.flatMap(d => d.channels.map(c => c.name)) }
  /** 所有通道额定功率 (扁平) */
  private get allBasePowers() { return this.devices.flatMap(d => d.channels.map(c => c.ratedPower)) }

  private gauss(mean = 0, std = 1): number {
    const u1 = Math.random(), u2 = Math.random()
    return mean + std * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
  }

  async readRealtime(): Promise<RealtimePayload> {
    const t = (Date.now() - this.start) / 1000

    const deviceDataList: DeviceRealtimeData[] = this.devices.map((dev, devIdx) => {
      // 每个设备有自己的电压/频率/温度 — 略有差异
      const voltageBase = 220 + devIdx * 0.5  // 不同设备的电压基线稍有不同
      const voltage = voltageBase + 2 * Math.sin(t / 30 + devIdx) + this.gauss(0, 0.3)
      const frequency = 50.0 + 0.02 * Math.sin(t / 60 + devIdx * 0.5) + this.gauss(0, 0.005)
      // 每颗 ATM90E32AS 一个温度, 主板2颗
      const chipCount = Math.ceil(dev.channels.length / 3)
      const chipTemps = Array.from({ length: chipCount }, (_, ci) =>
        +(33 + 3 * Math.sin(t / 120 + ci * 2) + this.gauss(0, 0.5) + devIdx * 0.3).toFixed(1)
      )

      const channels = dev.channels.map(ch => {
        const on = Math.random() > 0.05
        const base = on ? ch.ratedPower : 0
        const power = on ? Math.max(0, base + this.gauss(0, base * 0.03)) : 0
        const pf = on ? Math.min(1, Math.max(0.6, 0.92 + this.gauss(0, 0.03))) : 0
        const current = voltage > 0 && pf > 0 ? power / (voltage * pf) : 0
        return { name: ch.name, current: +current.toFixed(3), power: +power.toFixed(1), pf: +pf.toFixed(3) }
      })

      return {
        deviceId: dev.deviceId,
        deviceName: dev.deviceName,
        voltage: +voltage.toFixed(2),
        frequency: +frequency.toFixed(3),
        chipTemps,
        channels,
        totalPower: +channels.reduce((s, c) => s + c.power, 0).toFixed(1),
      }
    })

    const systemTotal = +deviceDataList.reduce((s, d) => s + d.totalPower, 0).toFixed(1)

    return {
      timestamp: new Date().toISOString(),
      devices: deviceDataList,
      totalPower: systemTotal,
    }
  }

  async readHistory(hours: number): Promise<HistoryData> {
    const names = this.allChannelNames
    const basePowers = this.allBasePowers
    const now = Date.now()
    const interval = hours <= 1 ? 10000 : hours <= 6 ? 60000 : 300000
    const points = Math.floor((hours * 3600000) / interval)
    const result: HistoryData = { time: [], voltage: [], channels: {} }
    names.forEach(n => (result.channels[n] = []))

    for (let j = 0; j < points; j++) {
      const ts = new Date(now - interval * (points - j))
      const hour = ts.getHours()
      const loadFactor = 0.3 + 0.7 * Math.max(0, Math.sin((Math.PI * (hour - 6)) / 16))
      result.time.push(ts.toISOString())
      result.voltage.push(+(220 + 2 * Math.sin((j * interval) / 300000) + this.gauss(0, 0.5)).toFixed(2))
      names.forEach((name, i) => {
        const base = basePowers[i] * loadFactor
        result.channels[name].push(+Math.max(0, base + this.gauss(0, base * 0.05)).toFixed(1))
      })
    }
    return result
  }

  async readDailyKwh(days: number): Promise<DailyKwh[]> {
    const names = this.allChannelNames
    const basePowers = this.allBasePowers
    const result: DailyKwh[] = []
    for (let d = 0; d < days; d++) {
      const date = new Date(Date.now() - (days - 1 - d) * 86400000).toISOString().slice(0, 10)
      const factor = 0.8 + 0.4 * Math.random()
      const channels: Record<string, number> = {}
      names.forEach((n, i) => {
        const avgHours = 10
        const dailyBase = (basePowers[i] * avgHours) / 1000
        channels[n] = +(dailyBase * factor + this.gauss(0, 0.5)).toFixed(2)
      })
      result.push({ date, channels, total: +Object.values(channels).reduce((a, b) => a + b, 0).toFixed(2) })
    }
    return result
  }

  async readMonthlyKwh(): Promise<MonthlyStats> {
    const names = this.allChannelNames
    const basePowers = this.allBasePowers
    const channels: Record<string, number> = {}
    names.forEach((n, i) => {
      const avgHours = 10
      channels[n] = +((basePowers[i] * avgHours * 30) / 1000).toFixed(1)
    })
    const total = +Object.values(channels).reduce((a, b) => a + b, 0).toFixed(1)
    return { channels, total, cost: calcTieredCost(total) }
  }
}
