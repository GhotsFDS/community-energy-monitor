import type { DeviceService } from './device.js'
import type { InfluxDBDataSource } from './influxdb.js'
import { fetchEsphomeSSE, buildHeartbeatFromSSE } from '../utils/esphome-sse.js'

/**
 * 主动轮询服务 — 定期访问已注册设备的 ESPHome Web Server /events 端点,
 * 将返回的传感器数据转化为心跳, 保持设备在线状态, 并写入 InfluxDB.
 */
export class DevicePoller {
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(
    private deviceSvc: DeviceService,
    private influxDs: InfluxDBDataSource | null = null,
    private intervalMs = 10_000,
    private timeoutMs = 5_000,
  ) {}

  start() {
    if (this.timer) return
    console.log(`[DevicePoller] 启动设备轮询 (间隔 ${this.intervalMs / 1000}s)`)
    this.pollAll()
    this.timer = setInterval(() => this.pollAll(), this.intervalMs)
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  private async pollAll() {
    const devices = this.deviceSvc.list()
    const targets = devices.filter(d =>
      d.ip &&
      d.ip !== '127.0.0.1' &&
      d.firmware !== 'simulated' &&
      d.configured
    )
    if (targets.length === 0) return

    const results = await Promise.allSettled(
      targets.map(async d => {
        const raw = await fetchEsphomeSSE(d.ip, this.timeoutMs)
        if (!raw) return null
        const hb = buildHeartbeatFromSSE(raw, d.ip, d.mac, d.model)
        if (!hb) return null

        // 更新设备状态
        this.deviceSvc.handleHeartbeat(hb)

        // 写入 InfluxDB
        if (this.influxDs) {
          const channelLabels = d.channels.filter(c => c.enabled).map(c => c.label)
          await this.influxDs.writeHeartbeat(hb, d.name, channelLabels)
        }

        return hb
      })
    )
  }
}
