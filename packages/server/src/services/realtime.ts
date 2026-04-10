import type { WebSocket } from 'ws'
import type { WsMessage } from '@cem/shared'
import type { DataSource } from './datasource.js'
import { AlarmService } from './alarm.js'

/** 实时数据广播服务 — 轮询数据源，推送给所有 WebSocket 客户端 */
export class RealtimeService {
  private clients = new Set<WebSocket>()
  private timer: ReturnType<typeof setInterval> | null = null
  private cleanupTimer: ReturnType<typeof setInterval> | null = null
  private _ds: DataSource
  alarm: AlarmService

  constructor(ds: DataSource) {
    this._ds = ds
    this.alarm = new AlarmService()
  }

  get dataSource() { return this._ds }
  set dataSource(ds: DataSource) { this._ds = ds }

  get connectedClients() { return this.clients.size }

  addClient(ws: WebSocket) {
    this.clients.add(ws)
    ws.on('close', () => this.clients.delete(ws))
  }

  start(intervalMs: number) {
    if (this.timer) return
    this.timer = setInterval(() => this.tick(), intervalMs)
    // 每小时自动清理过期告警 (保留24小时)
    this.cleanupTimer = setInterval(() => this.alarm.cleanupBefore(), 60 * 60 * 1000)
    console.log(`[RealtimeService] 已启动，推送间隔 ${intervalMs}ms`)
  }

  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null }
    if (this.cleanupTimer) { clearInterval(this.cleanupTimer); this.cleanupTimer = null }
  }

  private async tick() {
    try {
      const data = await this._ds.readRealtime()
      const newAlarms = this.alarm.evaluate(data)

      const msg: WsMessage = { type: 'realtime', data }
      const payload = JSON.stringify(msg)

      // 广播实时数据
      for (const ws of this.clients) {
        if (ws.readyState === 1) ws.send(payload)
      }

      // 广播新告警
      for (const alarm of newAlarms) {
        const alarmMsg = JSON.stringify({ type: 'alarm', data: alarm })
        for (const ws of this.clients) {
          if (ws.readyState === 1) ws.send(alarmMsg)
        }
      }
    } catch (e) {
      console.error('[RealtimeService] tick error:', e)
    }
  }
}
