import Fastify from 'fastify'
import cors from '@fastify/cors'
import fastifyWebsocket from '@fastify/websocket'
import fastifyStatic from '@fastify/static'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from './config.js'
import { SimulatedDataSource } from './services/simulator.js'
import { InfluxDBDataSource } from './services/influxdb.js'
import { RealtimeService } from './services/realtime.js'
import { DeviceService } from './services/device.js'
import { NetworkService } from './services/network.js'
import { DevicePoller } from './services/device-poller.js'
import { DiscoveryService } from './services/discovery.js'
import { registerRoutes } from './routes/index.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

async function main() {
  const app = Fastify({ logger: false })

  // 插件
  await app.register(cors, { origin: true })
  await app.register(fastifyWebsocket)

  // 生产环境：提供前端静态文件
  const webDist = path.resolve(__dirname, '../../web/dist')
  try {
    await app.register(fastifyStatic, { root: webDist, prefix: '/' })
    // SPA fallback
    app.setNotFoundHandler((_req, reply) => {
      reply.sendFile('index.html')
    })
    console.log(`[Static] 前端文件: ${webDist}`)
  } catch {
    console.log('[Static] 前端未构建，仅提供 API 服务')
  }

  // 设备服务 (先初始化，因为数据源需要通道配置)
  const deviceSvc = new DeviceService()

  // 数据源
  const influxDs = config.dataSource === 'influxdb' ? new InfluxDBDataSource(config.influx) : null
  const ds = influxDs || new SimulatedDataSource(deviceSvc.getSimulatorConfig())

  // 注入设备服务引用, 让 InfluxDB 数据源能动态查询通道信息
  if (influxDs) influxDs.setDeviceService(deviceSvc)

  // 服务
  const rt = new RealtimeService(ds)
  rt.start(config.realtimeInterval)

  // 网络分组服务
  const networkSvc = new NetworkService(deviceSvc)

  // 设备主动轮询 — 定期访问 ESPHome 设备获取状态并写入 InfluxDB
  const poller = new DevicePoller(deviceSvc, influxDs)
  poller.start()

  // 网络设备发现
  const discoverySvc = new DiscoveryService(deviceSvc)

  // 路由
  registerRoutes(app, rt, deviceSvc, networkSvc, discoverySvc)

  // 启动
  await app.listen({ port: config.port, host: '0.0.0.0' })

  const stats = deviceSvc.stats()
  console.log('')
  console.log('╔══════════════════════════════════════════════╗')
  console.log('║   社区用电可视化管理系统 — 后端服务            ║')
  console.log('╠══════════════════════════════════════════════╣')
  console.log(`║   HTTP API:  http://localhost:${config.port}            ║`)
  console.log(`║   WebSocket: ws://localhost:${config.port}/ws/realtime  ║`)
  console.log(`║   数据源:    ${config.dataSource.padEnd(30)}║`)
  console.log(`║   已注册设备: ${String(stats.total).padEnd(28)}║`)
  console.log('╚══════════════════════════════════════════════╝')
}

main().catch(console.error)
