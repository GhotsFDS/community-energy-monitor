import { InfluxDB, IPoint } from 'influx'
import type { RealtimePayload, HistoryData, DailyKwh, MonthlyStats, DeviceHeartbeat } from '@cem/shared'
import { calcTieredCost } from '@cem/shared'
import type { DataSource } from './datasource.js'
import type { DeviceService } from './device.js'

interface InfluxConfig {
  host: string
  port: number
  database: string
  username: string
  password: string
}

export class InfluxDBDataSource implements DataSource {
  private client: InfluxDB
  private deviceSvc: DeviceService | null = null

  constructor(cfg: InfluxConfig) {
    this.client = new InfluxDB({
      host: cfg.host,
      port: cfg.port,
      database: cfg.database,
      username: cfg.username,
      password: cfg.password,
    })
  }

  /** 注入设备服务引用, 用于动态查询通道信息 */
  setDeviceService(svc: DeviceService) {
    this.deviceSvc = svc
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    try {
      const names = await this.client.getDatabaseNames()
      const db = (this.client as any)._options?.database || 'homeassistant'
      if (names.includes(db)) return { ok: true, message: `连接成功，数据库 ${db} 可用` }
      return { ok: false, message: `数据库不存在，可用: ${names.join(', ')}` }
    } catch (e: any) {
      return { ok: false, message: `连接失败: ${e.message}` }
    }
  }

  // ==================== 写入 ====================

  /** 将设备心跳数据写入 InfluxDB */
  async writeHeartbeat(hb: DeviceHeartbeat, deviceName: string, channelLabels: string[]): Promise<void> {
    const points: IPoint[] = []
    const tags = { device: hb.deviceId }

    // 电压
    if (hb.voltage > 0) {
      points.push({ measurement: 'V', tags: { ...tags, entity_id: `${deviceName}_电压` }, fields: { value: hb.voltage } })
    }
    // 频率
    if (hb.frequency > 0) {
      points.push({ measurement: 'Hz', tags: { ...tags, entity_id: `${deviceName}_频率` }, fields: { value: hb.frequency } })
    }
    // 芯片温度
    hb.chips?.forEach((chip, i) => {
      if (chip.temperature > 0) {
        points.push({ measurement: '°C', tags: { ...tags, entity_id: `${deviceName}_芯片${i + 1}_温度` }, fields: { value: chip.temperature } })
      }
    })
    // 各通道
    hb.channels.forEach((ch, i) => {
      const label = channelLabels[i] || `通道${i + 1}`
      points.push(
        { measurement: 'W', tags: { ...tags, entity_id: `${label}_功率` }, fields: { value: ch.power } },
        { measurement: 'A', tags: { ...tags, entity_id: `${label}_电流` }, fields: { value: ch.current } },
      )
      if (ch.pf > 0) {
        points.push({ measurement: 'pf', tags: { ...tags, entity_id: `${label}_功率因数` }, fields: { value: ch.pf } })
      }
    })

    // 总功率
    const totalPower = hb.channels.reduce((s, c) => s + c.power, 0)
    points.push({ measurement: 'W', tags: { ...tags, entity_id: `${deviceName}_总功率` }, fields: { value: totalPower } })

    if (points.length > 0) {
      try {
        await this.client.writePoints(points)
      } catch (e) {
        console.error('[InfluxDB] 写入失败:', e)
      }
    }
  }

  // ==================== 查询 ====================

  /** 获取设备+通道配置 */
  private getDeviceChannels() {
    if (!this.deviceSvc) return { devices: [], channelNames: [] as string[] }
    const devices = this.deviceSvc.list().filter(d => d.configured && d.firmware !== 'simulated')
    const channelNames = devices.flatMap(d => d.channels.filter(c => c.enabled).map(c => c.label))
    return { devices, channelNames }
  }

  private async queryLast(measurement: string, entityId: string): Promise<number | null> {
    try {
      const rows = await this.client.query(
        `SELECT last("value") AS val FROM "${measurement}" WHERE "entity_id" = '${entityId}' AND time > now() - 5m`
      )
      return rows.length > 0 ? (rows[0] as any).val : null
    } catch {
      return null
    }
  }

  async readRealtime(): Promise<RealtimePayload> {
    const { devices } = this.getDeviceChannels()

    const devPayloads = await Promise.all(devices.map(async dev => {
      const voltage = (await this.queryLast('V', `${dev.name}_电压`)) ?? 0
      const frequency = (await this.queryLast('Hz', `${dev.name}_频率`)) ?? 0

      // 芯片温度
      const chipTemps: number[] = []
      for (let i = 1; i <= 2; i++) {
        const t = await this.queryLast('°C', `${dev.name}_芯片${i}_温度`)
        if (t !== null) chipTemps.push(+t.toFixed(1))
      }

      // 通道数据
      const channels = await Promise.all(
        dev.channels.filter(c => c.enabled).map(async ch => {
          const power = (await this.queryLast('W', `${ch.label}_功率`)) ?? 0
          const current = (await this.queryLast('A', `${ch.label}_电流`)) ?? 0
          const pf = (await this.queryLast('pf', `${ch.label}_功率因数`)) ?? 0
          return { name: ch.label, current: +current.toFixed(3), power: +power.toFixed(1), pf: +pf.toFixed(3) }
        })
      )

      const totalPower = +channels.reduce((s, c) => s + c.power, 0).toFixed(1)

      return {
        deviceId: dev.id,
        deviceName: dev.name,
        voltage: +voltage.toFixed(2),
        frequency: +frequency.toFixed(3),
        chipTemps,
        channels,
        totalPower,
      }
    }))

    const totalPower = +devPayloads.reduce((s, d) => s + d.totalPower, 0).toFixed(1)

    return {
      timestamp: new Date().toISOString(),
      devices: devPayloads,
      totalPower,
    }
  }

  async readHistory(hours: number): Promise<HistoryData> {
    const { channelNames } = this.getDeviceChannels()
    if (channelNames.length === 0) return { time: [], voltage: [], channels: {} }

    let rp = '', interval = '10s'
    if (hours <= 1) { rp = ''; interval = '10s' }
    else if (hours <= 24 * 7) { rp = ''; interval = '5m' }
    else { rp = ''; interval = '1h' }

    const fn = 'mean("value")'

    // 从第一个设备取电压时间轴
    const devices = this.deviceSvc ? this.deviceSvc.list().filter(d => d.configured && d.firmware !== 'simulated') : []
    const voltEntityId = devices.length > 0 ? `${devices[0].name}_电压` : '电压'

    const result: HistoryData = { time: [], voltage: [], channels: {} }
    channelNames.forEach(n => (result.channels[n] = []))

    try {
      const vRows = await this.client.query(
        `SELECT ${fn} AS v FROM "V" WHERE "entity_id" = '${voltEntityId}' AND time > now() - ${hours}h GROUP BY time(${interval}) fill(linear)`
      )
      for (const row of vRows) {
        const r = row as any
        if (r.v == null) continue
        result.time.push(r.time.toISOString())
        result.voltage.push(+r.v.toFixed(2))
      }

      for (const name of channelNames) {
        const pRows = await this.client.query(
          `SELECT ${fn} AS p FROM "W" WHERE "entity_id" = '${name}_功率' AND time > now() - ${hours}h GROUP BY time(${interval}) fill(0)`
        )
        const vals = (pRows as any[]).map(r => +(r.p || 0).toFixed(1)).slice(0, result.time.length)
        while (vals.length < result.time.length) vals.push(0)
        result.channels[name] = vals
      }
    } catch (e) {
      console.error('[InfluxDB] readHistory error:', e)
    }

    return result
  }

  async readDailyKwh(days: number): Promise<DailyKwh[]> {
    const { devices, channelNames } = this.getDeviceChannels()
    if (devices.length === 0) return []

    const totalEntityId = devices.length > 0 ? `${devices[0].name}_总功率` : '总功率'

    try {
      const rows = await this.client.query(
        `SELECT integral("value")/3600000 AS kwh FROM "W" WHERE "entity_id" = '${totalEntityId}' AND time > now() - ${days}d GROUP BY time(1d)`
      )
      const chCount = channelNames.length || 1
      return (rows as any[]).map(r => {
        const total = +(r.kwh || 0).toFixed(2)
        const channels: Record<string, number> = {}
        channelNames.forEach(n => { channels[n] = +(total / chCount).toFixed(2) })
        return { date: r.time.toISOString().slice(0, 10), channels, total }
      })
    } catch {
      return []
    }
  }

  async readMonthlyKwh(): Promise<MonthlyStats> {
    const { channelNames } = this.getDeviceChannels()
    const channels: Record<string, number> = {}

    for (const name of channelNames) {
      try {
        const rows = await this.client.query(
          `SELECT integral("value")/3600000 AS kwh FROM "W" WHERE "entity_id" = '${name}_功率' AND time > now() - 30d`
        )
        channels[name] = rows.length > 0 ? +((rows[0] as any).kwh || 0).toFixed(1) : 0
      } catch {
        channels[name] = 0
      }
    }
    const total = +Object.values(channels).reduce((a, b) => a + b, 0).toFixed(1)
    return { channels, total, cost: calcTieredCost(total) }
  }
}
