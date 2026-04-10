import type { RealtimePayload, AlarmRecord, AlarmConfig } from '@cem/shared'
import { DEFAULT_ALARM_CONFIG } from '@cem/shared'

const MAX_LOG = 200

export class AlarmService {
  config: AlarmConfig = { ...DEFAULT_ALARM_CONFIG }
  log: AlarmRecord[] = []

  evaluate(data: RealtimePayload): AlarmRecord[] {
    const newAlarms: AlarmRecord[] = []
    const now = data.timestamp

    for (const dev of data.devices) {
      if (dev.voltage > this.config.overvoltage) {
        newAlarms.push({ time: now, level: '严重', type: '过压告警',
          detail: `[${dev.deviceName}] 电压 ${dev.voltage}V 超过阈值 ${this.config.overvoltage}V` })
      }
      if (dev.voltage < this.config.undervoltage) {
        newAlarms.push({ time: now, level: '严重', type: '欠压告警',
          detail: `[${dev.deviceName}] 电压 ${dev.voltage}V 低于阈值 ${this.config.undervoltage}V` })
      }
      if (dev.totalPower > this.config.overload) {
        newAlarms.push({ time: now, level: '警告', type: '功率过载',
          detail: `[${dev.deviceName}] 总功率 ${dev.totalPower}W 超过阈值 ${this.config.overload}W` })
      }
      for (const ch of dev.channels) {
        if (ch.pf > 0 && ch.pf < this.config.lowPf) {
          newAlarms.push({ time: now, level: '提示', type: '功率因数低',
            detail: `[${dev.deviceName}] ${ch.name} PF=${ch.pf} 低于 ${this.config.lowPf}` })
        }
      }
    }

    if (newAlarms.length) {
      this.log.unshift(...newAlarms)
      if (this.log.length > MAX_LOG) this.log.length = MAX_LOG
    }
    return newAlarms
  }

  /** 清除全部告警日志 */
  clearLog() { this.log = [] }

  /** 按时间清理过期告警（默认保留24小时内） */
  cleanupBefore(maxAgeMs = 24 * 60 * 60 * 1000) {
    const cutoff = new Date(Date.now() - maxAgeMs).toISOString()
    this.log = this.log.filter((a) => a.time >= cutoff)
  }
}
