import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DeviceService } from '../services/device.js'
import type { DeviceHeartbeat } from '@cem/shared'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const TEST_DATA_FILE = path.resolve(__dirname, '../../../data/devices.test.json')

function makeHeartbeat(overrides: Partial<DeviceHeartbeat> = {}): DeviceHeartbeat {
  return {
    deviceId: 'test-meter',
    mac: 'AA:BB:CC:DD:EE:01',
    ip: '192.168.1.100',
    firmware: 'esphome-test',
    board: 'esp32dev',
    model: 'ATM90E32AS_MAIN',
    uptime: 3600,
    freeHeap: 100000,
    wifiRssi: -55,
    chips: [{ id: 1, csPin: 5, channels: 3, temperature: 35 }],
    voltage: 220,
    frequency: 50,
    channels: [
      { index: 0, power: 500, current: 2.5, pf: 0.95, energy: 10 },
      { index: 1, power: 300, current: 1.5, pf: 0.9, energy: 5 },
    ],
    ...overrides,
  }
}

describe('DeviceService', () => {
  let svc: DeviceService

  beforeEach(() => {
    // 清理测试数据文件
    if (fs.existsSync(TEST_DATA_FILE)) fs.unlinkSync(TEST_DATA_FILE)
    svc = new DeviceService()
  })

  afterEach(() => {
    if (fs.existsSync(TEST_DATA_FILE)) fs.unlinkSync(TEST_DATA_FILE)
  })

  describe('心跳处理', () => {
    it('新设备首次心跳自动注册', () => {
      const result = svc.handleHeartbeat(makeHeartbeat())
      assert.equal(result.isNew, true)
      assert.equal(result.device.mac, 'AA:BB:CC:DD:EE:01')
      assert.equal(result.device.status, 'pending')
      assert.equal(result.device.configured, false)
    })

    it('已有设备心跳更新状态为 online', () => {
      svc.handleHeartbeat(makeHeartbeat())
      const result = svc.handleHeartbeat(makeHeartbeat({ uptime: 7200 }))
      assert.equal(result.isNew, false)
      assert.equal(result.device.status, 'online')
      assert.equal(result.device.uptime, 7200)
    })

    it('MAC 地址生成唯一 ID', () => {
      const r1 = svc.handleHeartbeat(makeHeartbeat({ mac: 'AA:BB:CC:DD:EE:01' }))
      const r2 = svc.handleHeartbeat(makeHeartbeat({ mac: 'AA:BB:CC:DD:EE:02' }))
      assert.notEqual(r1.device.id, r2.device.id)
      assert.equal(r1.device.id, 'dev_aabbccddee01')
      assert.equal(r2.device.id, 'dev_aabbccddee02')
    })

    it('心跳更新 IP 和运行信息', () => {
      svc.handleHeartbeat(makeHeartbeat())
      const result = svc.handleHeartbeat(makeHeartbeat({
        ip: '192.168.1.200',
        wifiRssi: -40,
        freeHeap: 80000,
      }))
      assert.equal(result.device.ip, '192.168.1.200')
      assert.equal(result.device.wifiRssi, -40)
      assert.equal(result.device.freeHeap, 80000)
    })
  })

  describe('CRUD', () => {
    it('list 返回所有设备', () => {
      svc.handleHeartbeat(makeHeartbeat({ mac: 'AA:BB:CC:DD:EE:01' }))
      svc.handleHeartbeat(makeHeartbeat({ mac: 'AA:BB:CC:DD:EE:02' }))
      const list = svc.list()
      // 有模拟设备 + 2 个新设备
      assert.ok(list.length >= 2)
    })

    it('get 获取单个设备', () => {
      svc.handleHeartbeat(makeHeartbeat())
      const dev = svc.get('dev_aabbccddee01')
      assert.ok(dev)
      assert.equal(dev.mac, 'AA:BB:CC:DD:EE:01')
    })

    it('update 更新名称和位置', () => {
      svc.handleHeartbeat(makeHeartbeat())
      const updated = svc.update('dev_aabbccddee01', { name: '测试设备', location: 'A栋' })
      assert.ok(updated)
      assert.equal(updated.name, '测试设备')
      assert.equal(updated.location, 'A栋')
      assert.equal(updated.configured, true)
    })

    it('update 支持 apHidden 字段', () => {
      svc.handleHeartbeat(makeHeartbeat())
      const updated = svc.update('dev_aabbccddee01', { apHidden: true })
      assert.ok(updated)
      assert.equal(updated.apHidden, true)
    })

    it('delete 删除设备', () => {
      svc.handleHeartbeat(makeHeartbeat())
      assert.equal(svc.delete('dev_aabbccddee01'), true)
      assert.equal(svc.get('dev_aabbccddee01'), undefined)
    })

    it('delete 不存在的设备返回 false', () => {
      assert.equal(svc.delete('dev_nonexistent'), false)
    })

    it('create 手动添加设备', () => {
      const dev = svc.create({
        deviceId: 'manual-device',
        name: '手动设备',
        mac: '11:22:33:44:55:66',
        ip: '192.168.1.50',
        model: 'ATM90E32AS_MAIN',
      })
      assert.equal(dev.name, '手动设备')
      assert.equal(dev.configured, true)
      assert.equal(dev.status, 'offline')
    })

    it('create 重复 MAC 抛异常', () => {
      const mac = 'FF:EE:DD:CC:BB:AA'
      svc.create({ deviceId: 'a', name: 'a', mac, ip: '1.2.3.4', model: 'ATM90E32AS_MAIN' })
      assert.throws(() => {
        svc.create({ deviceId: 'b', name: 'b', mac, ip: '1.2.3.5', model: 'ATM90E32AS_MAIN' })
      }, /已存在/)
    })
  })

  describe('通道配置', () => {
    it('updateChannels 更新通道并标记为 configured', () => {
      svc.handleHeartbeat(makeHeartbeat())
      const channels = [
        { index: 0, label: '照明', circuitType: 'lighting' as const, ratedPower: 800, ctRatio: 100, phase: 'single' as const, enabled: true, location: '' },
      ]
      const updated = svc.updateChannels('dev_aabbccddee01', channels)
      assert.ok(updated)
      assert.equal(updated.channels.length, 1)
      assert.equal(updated.channels[0].label, '照明')
      assert.equal(updated.configured, true)
    })
  })

  describe('统计', () => {
    it('stats 返回正确统计', () => {
      const mac1 = 'CC:DD:EE:FF:00:01'
      const mac2 = 'CC:DD:EE:FF:00:02'
      svc.handleHeartbeat(makeHeartbeat({ mac: mac1 }))
      svc.handleHeartbeat(makeHeartbeat({ mac: mac2 }))
      const stats = svc.stats()
      assert.ok(stats.total >= 2)
      // 首次心跳新设备为 pending
      const dev1 = svc.get('dev_' + mac1.replace(/:/g, '').toLowerCase())
      assert.ok(dev1)
      assert.equal(dev1.status, 'pending')
    })
  })

  describe('YAML 生成', () => {
    it('generateEsphomeYaml 包含设备信息', () => {
      svc.handleHeartbeat(makeHeartbeat())
      svc.update('dev_aabbccddee01', { name: '测试' })
      const yaml = svc.generateEsphomeYaml('dev_aabbccddee01')
      assert.ok(yaml)
      assert.ok(yaml.includes('测试'))
      assert.ok(yaml.includes('AA:BB:CC:DD:EE:01'))
    })

    it('apHidden=false 时不含 ap_timeout', () => {
      svc.handleHeartbeat(makeHeartbeat())
      svc.update('dev_aabbccddee01', { apHidden: false })
      const yaml = svc.generateEsphomeYaml('dev_aabbccddee01')!
      assert.ok(!yaml.includes('ap_timeout'))
    })

    it('apHidden=true 时包含 ap_timeout: 0s', () => {
      svc.handleHeartbeat(makeHeartbeat())
      svc.update('dev_aabbccddee01', { apHidden: true })
      const yaml = svc.generateEsphomeYaml('dev_aabbccddee01')!
      assert.ok(yaml.includes('ap_timeout: 0s'))
    })
  })
})
