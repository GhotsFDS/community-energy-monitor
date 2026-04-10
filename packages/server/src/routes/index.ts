import type { FastifyInstance } from 'fastify'
import type { RealtimeService } from '../services/realtime.js'
import type { DeviceService } from '../services/device.js'
import type { NetworkService } from '../services/network.js'
import type { DiscoveryService } from '../services/discovery.js'
import { SimulatedDataSource } from '../services/simulator.js'
import { InfluxDBDataSource } from '../services/influxdb.js'
import { DEVICE_PRESETS } from '@cem/shared'
import type { DeviceHeartbeat, DeviceChannel, DeviceModel, NetworkLevel } from '@cem/shared'

// ==================== 输入校验工具 ====================

/** 校验必填字符串字段 */
function requireStrings(body: Record<string, unknown>, fields: string[]): string | null {
  for (const f of fields) {
    if (typeof body[f] !== 'string' || !(body[f] as string).trim()) {
      return `缺少必填字段: ${f}`
    }
  }
  return null
}

/** 校验 MAC 地址格式 */
function isValidMac(mac: string): boolean {
  return /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(mac)
}

export function registerRoutes(app: FastifyInstance, rt: RealtimeService, deviceSvc: DeviceService, networkSvc: NetworkService, discoverySvc: DiscoveryService) {
  // ==================== WebSocket 实时推送 ====================
  app.get('/ws/realtime', { websocket: true }, (socket) => {
    rt.addClient(socket)
    const registry = deviceSvc.getChannelRegistry()
    socket.send(JSON.stringify({
      type: 'connected',
      data: {
        mode: rt.dataSource instanceof SimulatedDataSource ? 'simulated' : 'influxdb',
        channels: registry,
      }
    }))
  })

  // ==================== REST: 实时数据快照 ====================
  app.get('/api/realtime', async () => {
    return rt.dataSource.readRealtime()
  })

  // ==================== REST: 历史数据 ====================
  app.get<{ Querystring: { hours?: string } }>('/api/history', async (req) => {
    const hours = parseInt(req.query.hours || '24')
    return rt.dataSource.readHistory(hours)
  })

  // ==================== REST: 每日用电量 ====================
  app.get<{ Querystring: { days?: string } }>('/api/daily-kwh', async (req) => {
    const days = parseInt(req.query.days || '30')
    return rt.dataSource.readDailyKwh(days)
  })

  // ==================== REST: 月度统计 ====================
  app.get('/api/monthly-kwh', async () => {
    return rt.dataSource.readMonthlyKwh()
  })

  // ==================== REST: 告警 ====================
  app.get('/api/alarms', async () => rt.alarm.log.slice(0, 50))

  app.get('/api/alarm-config', async () => rt.alarm.config)

  app.post<{ Body: Record<string, number> }>('/api/alarm-config', async (req) => {
    const body = req.body
    if (body.overvoltage != null) rt.alarm.config.overvoltage = body.overvoltage
    if (body.undervoltage != null) rt.alarm.config.undervoltage = body.undervoltage
    if (body.overload != null) rt.alarm.config.overload = body.overload
    if (body.lowPf != null) rt.alarm.config.lowPf = body.lowPf
    return { status: 'ok' }
  })

  app.post('/api/alarms/clear', async () => {
    rt.alarm.clearLog()
    return { status: 'ok' }
  })

  // ==================== REST: 系统状态 ====================
  app.get('/api/system/status', async () => ({
    mode: rt.dataSource instanceof SimulatedDataSource ? 'simulated' : 'influxdb',
    connectedClients: rt.connectedClients,
    uptime: process.uptime(),
    lastUpdate: new Date().toISOString(),
    devices: deviceSvc.stats(),
  }))

  // ==================== REST: 切换数据源 ====================
  app.post<{ Body: { mode: string; host?: string; port?: number; database?: string; username?: string; password?: string } }>(
    '/api/system/datasource', async (req) => {
      const { mode, host, port, database, username, password } = req.body
      if (mode === 'simulated') {
        rt.dataSource = new SimulatedDataSource()
        return { status: 'ok', message: '已切换到模拟数据模式' }
      }
      if (mode === 'influxdb') {
        const ds = new InfluxDBDataSource({
          host: host || 'localhost',
          port: port || 8086,
          database: database || 'homeassistant',
          username: username || 'homeassistant',
          password: password || '',
        })
        const result = await ds.testConnection()
        if (result.ok) {
          rt.dataSource = ds
          return { status: 'ok', message: result.message }
        }
        return { status: 'error', message: result.message }
      }
      return { status: 'error', message: '未知模式' }
    }
  )

  // ============================================================
  //  设备管理 API
  // ============================================================

  /** 设备心跳上报 — ESP32 定期 POST */
  app.post<{ Body: DeviceHeartbeat }>('/api/devices/heartbeat', async (req, reply) => {
    if (!req.body || !req.body.mac) return reply.code(400).send({ error: '缺少必填字段: mac' })
    const result = deviceSvc.handleHeartbeat(req.body)
    return {
      status: 'ok',
      isNew: result.isNew,
      deviceId: result.device.id,
      message: result.isNew ? '新设备已注册，等待配置' : '心跳已更新',
    }
  })

  /** 获取设备列表 */
  app.get('/api/devices', async () => {
    return deviceSvc.list()
  })

  /** 获取设备统计 */
  app.get('/api/devices/stats', async () => {
    return deviceSvc.stats()
  })

  /** 获取预设方案列表 */
  app.get('/api/devices/presets', async () => {
    return DEVICE_PRESETS
  })

  /** 获取单个设备 */
  app.get<{ Params: { id: string } }>('/api/devices/:id', async (req, reply) => {
    const device = deviceSvc.get(req.params.id)
    if (!device) return reply.code(404).send({ error: '设备不存在' })
    return device
  })

  /** 手动添加设备 */
  app.post<{ Body: {
    deviceId: string; name: string; mac: string; ip: string;
    model: DeviceModel; location?: string; tags?: string[]
  } }>('/api/devices', async (req, reply) => {
    const err = requireStrings(req.body as Record<string, unknown>, ['deviceId', 'name', 'mac'])
    if (err) return reply.code(400).send({ error: err })
    if (!isValidMac(req.body.mac)) return reply.code(400).send({ error: 'MAC地址格式无效，应为 AA:BB:CC:DD:EE:FF' })
    try {
      const device = deviceSvc.create(req.body)
      return { status: 'ok', device }
    } catch (e: any) {
      return reply.code(400).send({ error: e.message })
    }
  })

  /** 更新设备信息 */
  app.put<{ Params: { id: string }; Body: { name?: string; location?: string; tags?: string[]; model?: DeviceModel; apHidden?: boolean } }>(
    '/api/devices/:id', async (req, reply) => {
      const device = deviceSvc.update(req.params.id, req.body)
      if (!device) return reply.code(404).send({ error: '设备不存在' })
      return { status: 'ok', device }
    }
  )

  /** 更新设备通道配置 */
  app.put<{ Params: { id: string }; Body: { channels: DeviceChannel[] } }>(
    '/api/devices/:id/channels', async (req, reply) => {
      const device = deviceSvc.updateChannels(req.params.id, req.body.channels)
      if (!device) return reply.code(404).send({ error: '设备不存在' })
      return { status: 'ok', device }
    }
  )

  /** 应用预设方案 */
  app.post<{ Params: { id: string }; Body: { presetId: string } }>(
    '/api/devices/:id/apply-preset', async (req, reply) => {
      const device = deviceSvc.applyPreset(req.params.id, req.body.presetId)
      if (!device) return reply.code(400).send({ error: '设备或预设不存在' })
      return { status: 'ok', device }
    }
  )

  /** 删除设备 */
  app.delete<{ Params: { id: string } }>('/api/devices/:id', async (req, reply) => {
    const ok = deviceSvc.delete(req.params.id)
    if (!ok) return reply.code(404).send({ error: '设备不存在' })
    return { status: 'ok' }
  })

  /** 生成 ESPHome YAML */
  app.get<{ Params: { id: string } }>('/api/devices/:id/esphome-yaml', async (req, reply) => {
    const yaml = deviceSvc.generateEsphomeYaml(req.params.id)
    if (!yaml) return reply.code(404).send({ error: '设备不存在' })
    return { yaml }
  })

  /** 获取活跃通道名列表 */
  app.get('/api/devices/channels/active', async () => {
    return deviceSvc.getActiveChannelNames()
  })

  // ==================== 通道注册表 ====================
  /** 获取全局通道注册表 (前端核心数据源) */
  app.get('/api/channels', async () => {
    return deviceSvc.getChannelRegistry()
  })

  // ============================================================
  //  网络分组管理 API
  // ============================================================

  /** 获取所有网络分组 */
  app.get('/api/networks', async () => networkSvc.list())

  /** 获取网络分组统计树 */
  app.get('/api/networks/stats', async () => networkSvc.getStatsTree())

  /** 获取网络拓扑图数据 */
  app.get('/api/networks/topology', async () => networkSvc.getTopologyData())

  /** 创建网络分组 */
  app.post<{ Body: { name: string; parentId: string | null; level: NetworkLevel; description?: string } }>(
    '/api/networks', async (req, reply) => {
      const err = requireStrings(req.body as Record<string, unknown>, ['name', 'level'])
      if (err) return reply.code(400).send({ error: err })
      const validLevels = ['area', 'building', 'floor', 'room', 'custom']
      if (!validLevels.includes(req.body.level)) return reply.code(400).send({ error: '无效的层级类型' })
      const group = networkSvc.create(req.body)
      return { status: 'ok', group }
    }
  )

  /** 更新网络分组 */
  app.put<{ Params: { id: string }; Body: { name?: string; description?: string; parentId?: string | null; level?: NetworkLevel; color?: string } }>(
    '/api/networks/:id', async (req, reply) => {
      const group = networkSvc.update(req.params.id, req.body)
      if (!group) return reply.code(404).send({ error: '分组不存在' })
      return { status: 'ok', group }
    }
  )

  /** 删除网络分组 */
  app.delete<{ Params: { id: string } }>('/api/networks/:id', async (req, reply) => {
    const ok = networkSvc.delete(req.params.id)
    if (!ok) return reply.code(404).send({ error: '分组不存在' })
    return { status: 'ok' }
  })

  /** 将设备加入分组 */
  app.post<{ Params: { id: string }; Body: { deviceId: string } }>(
    '/api/networks/:id/devices', async (req, reply) => {
      const ok = networkSvc.addDevice(req.params.id, req.body.deviceId)
      if (!ok) return reply.code(404).send({ error: '分组不存在' })
      return { status: 'ok' }
    }
  )

  /** 从分组移除设备 */
  app.delete<{ Params: { id: string; deviceId: string } }>(
    '/api/networks/:id/devices/:deviceId', async (req, reply) => {
      const ok = networkSvc.removeDevice(req.params.id, req.params.deviceId)
      if (!ok) return reply.code(404).send({ error: '分组不存在' })
      return { status: 'ok' }
    }
  )

  // ============================================================
  //  网络设备发现 API
  // ============================================================

  /** 启动子网扫描 */
  app.post<{ Body: { subnet?: string } }>('/api/discovery/scan', async (req) => {
    const current = discoverySvc.getStatus()
    if (current.scanning) return { status: 'already_scanning' }
    // 异步启动, 不等待完成
    discoverySvc.startScan(req.body?.subnet)
    return { status: 'started' }
  })

  /** 轮询扫描进度 */
  app.get('/api/discovery/status', async () => {
    return discoverySvc.getStatus()
  })

  /** 注册发现的设备 */
  app.post<{ Body: { ip: string; mac: string; name?: string } }>('/api/discovery/register', async (req, reply) => {
    const { ip, mac, name } = req.body
    if (!ip) return reply.code(400).send({ error: '缺少 IP' })
    if (!mac || mac === '未知') return reply.code(400).send({ error: '无法获取 MAC 地址，请手动添加设备' })

    // 构造心跳让 DeviceService 自动注册
    const hb: DeviceHeartbeat = {
      deviceId: name || `esphome-${ip.split('.').pop()}`,
      mac,
      ip,
      firmware: 'esphome',
      board: 'esp32dev',
      model: 'ATM90E32AS_MAIN',
      uptime: 0,
      freeHeap: 0,
      wifiRssi: 0,
      chips: [],
      voltage: 0,
      frequency: 0,
      channels: Array.from({ length: 6 }, (_, i) => ({
        index: i, power: 0, current: 0, pf: 1, energy: 0,
      })),
    }
    const result = deviceSvc.handleHeartbeat(hb)
    if (name) deviceSvc.update(result.device.id, { name })
    return { status: 'ok', device: result.device }
  })

  /** 取消扫描 */
  app.post('/api/discovery/cancel', async () => {
    discoverySvc.cancelScan()
    return { status: 'ok' }
  })
}
