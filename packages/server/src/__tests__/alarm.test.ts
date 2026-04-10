import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { AlarmService } from '../services/alarm.js'
import type { RealtimePayload, DeviceRealtimeData } from '@cem/shared'

function makeDevice(overrides: Partial<DeviceRealtimeData> = {}): DeviceRealtimeData {
  return {
    deviceId: 'test-device',
    deviceName: '测试设备',
    voltage: 220,
    frequency: 50,
    chipTemps: [35],
    channels: [{ name: '照明', current: 1, power: 220, pf: 0.95 }],
    totalPower: 220,
    ...overrides,
  }
}

function makePayload(devices: DeviceRealtimeData[]): RealtimePayload {
  return {
    timestamp: new Date().toISOString(),
    devices,
    totalPower: devices.reduce((s, d) => s + d.totalPower, 0),
  }
}

describe('AlarmService', () => {
  let alarm: AlarmService

  beforeEach(() => {
    alarm = new AlarmService()
  })

  it('正常数据不产生告警', () => {
    const result = alarm.evaluate(makePayload([makeDevice()]))
    assert.equal(result.length, 0)
    assert.equal(alarm.log.length, 0)
  })

  it('过压告警', () => {
    const result = alarm.evaluate(makePayload([makeDevice({ voltage: 260 })]))
    assert.equal(result.length, 1)
    assert.equal(result[0].type, '过压告警')
    assert.equal(result[0].level, '严重')
  })

  it('欠压告警', () => {
    const result = alarm.evaluate(makePayload([makeDevice({ voltage: 190 })]))
    assert.equal(result.length, 1)
    assert.equal(result[0].type, '欠压告警')
  })

  it('功率过载告警', () => {
    const result = alarm.evaluate(makePayload([makeDevice({ totalPower: 6000 })]))
    assert.equal(result.length, 1)
    assert.equal(result[0].type, '功率过载')
    assert.equal(result[0].level, '警告')
  })

  it('低功率因数告警', () => {
    const dev = makeDevice({
      channels: [{ name: '照明', current: 1, power: 100, pf: 0.5 }],
    })
    const result = alarm.evaluate(makePayload([dev]))
    assert.equal(result.length, 1)
    assert.equal(result[0].type, '功率因数低')
    assert.equal(result[0].level, '提示')
  })

  it('PF=0 不触发低功率因数告警（设备未接负载）', () => {
    const dev = makeDevice({
      channels: [{ name: '空闲', current: 0, power: 0, pf: 0 }],
    })
    const result = alarm.evaluate(makePayload([dev]))
    assert.equal(result.length, 0)
  })

  it('同时触发多种告警', () => {
    const dev = makeDevice({
      voltage: 260,
      totalPower: 6000,
      channels: [{ name: '照明', current: 10, power: 2000, pf: 0.5 }],
    })
    const result = alarm.evaluate(makePayload([dev]))
    assert.ok(result.length >= 3, '应至少触发3种告警')
  })

  it('告警日志不超过最大限制 (200)', () => {
    for (let i = 0; i < 210; i++) {
      alarm.evaluate(makePayload([makeDevice({ voltage: 260 })]))
    }
    assert.ok(alarm.log.length <= 200)
  })

  it('clearLog 清空日志', () => {
    alarm.evaluate(makePayload([makeDevice({ voltage: 260 })]))
    assert.ok(alarm.log.length > 0)
    alarm.clearLog()
    assert.equal(alarm.log.length, 0)
  })

  it('cleanupBefore 按时间清理过期告警', () => {
    // 插入一条"过去"告警
    const oldTime = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString()
    alarm.log.push({ time: oldTime, level: '提示', type: '过压告警', detail: '旧告警' })
    // 插入一条"新"告警
    alarm.log.push({ time: new Date().toISOString(), level: '提示', type: '过压告警', detail: '新告警' })

    assert.equal(alarm.log.length, 2)
    alarm.cleanupBefore(24 * 60 * 60 * 1000) // 保留24小时内
    assert.equal(alarm.log.length, 1)
    assert.ok(alarm.log[0].detail.includes('新告警'))
  })

  it('自定义告警阈值', () => {
    alarm.config.overvoltage = 240
    const result = alarm.evaluate(makePayload([makeDevice({ voltage: 245 })]))
    assert.equal(result.length, 1)
    assert.equal(result[0].type, '过压告警')
  })
})
