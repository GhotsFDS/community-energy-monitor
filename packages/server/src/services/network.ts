import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { NetworkGroup, NetworkGroupStats, NetworkLevel } from '@cem/shared'
import type { DeviceService } from './device.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_FILE = path.resolve(__dirname, '../../../data/networks.json')

const GROUP_COLORS = [
  '#E74C3C', '#3498DB', '#2ECC71', '#F39C12', '#9B59B6',
  '#1ABC9C', '#E67E22', '#34495E', '#16A085', '#D35400',
]

/** 网络分组管理服务 — JSON 文件持久化 */
export class NetworkService {
  private groups: Map<string, NetworkGroup> = new Map()
  private deviceSvc: DeviceService

  constructor(deviceSvc: DeviceService) {
    this.deviceSvc = deviceSvc
    this.load()
    if (this.groups.size === 0) this.seedDemoGroups()
  }

  // ==================== 持久化 ====================

  private load() {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'))
        for (const g of raw) this.groups.set(g.id, g)
        console.log(`[NetworkService] 已加载 ${this.groups.size} 个网络分组`)
      }
    } catch (e) {
      console.error('[NetworkService] 加载网络分组失败:', e)
    }
  }

  private save() {
    try {
      const dir = path.dirname(DATA_FILE)
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(DATA_FILE, JSON.stringify([...this.groups.values()], null, 2), 'utf-8')
    } catch (e) {
      console.error('[NetworkService] 保存网络分组失败:', e)
    }
  }

  // ==================== 演示数据 ====================

  private seedDemoGroups() {
    const now = new Date().toISOString()
    const demoDeviceId = 'dev_000000000001'
    const groups: NetworkGroup[] = [
      {
        id: 'net_area_main', name: '社区主网络', parentId: null, level: 'area',
        description: '社区用电监测总网络', deviceIds: [],
        color: GROUP_COLORS[0], createdAt: now, updatedAt: now,
      },
      {
        id: 'net_bldg_1', name: '1号楼', parentId: 'net_area_main', level: 'building',
        description: '1号楼用电监测', deviceIds: [demoDeviceId],
        color: GROUP_COLORS[1], createdAt: now, updatedAt: now,
      },
      {
        id: 'net_bldg_2', name: '2号楼', parentId: 'net_area_main', level: 'building',
        description: '2号楼用电监测', deviceIds: [],
        color: GROUP_COLORS[2], createdAt: now, updatedAt: now,
      },
      {
        id: 'net_public', name: '公共区域', parentId: 'net_area_main', level: 'custom',
        description: '公共设施用电', deviceIds: [],
        color: GROUP_COLORS[3], createdAt: now, updatedAt: now,
      },
    ]
    for (const g of groups) this.groups.set(g.id, g)
    // 更新演示设备的 networkGroupId
    const demoDev = this.deviceSvc.get(demoDeviceId)
    if (demoDev) {
      demoDev.networkGroupId = 'net_bldg_1'
      this.deviceSvc.update(demoDeviceId, {})
    }
    this.save()
    console.log('[NetworkService] 已创建演示网络分组 (4个)')
  }

  // ==================== CRUD ====================

  list(): NetworkGroup[] {
    return [...this.groups.values()]
  }

  get(id: string): NetworkGroup | undefined {
    return this.groups.get(id)
  }

  /** 获取顶层分组 */
  roots(): NetworkGroup[] {
    return [...this.groups.values()].filter(g => g.parentId === null)
  }

  /** 获取子分组 */
  children(parentId: string): NetworkGroup[] {
    return [...this.groups.values()].filter(g => g.parentId === parentId)
  }

  create(data: { name: string; parentId: string | null; level: NetworkLevel; description?: string }): NetworkGroup {
    const id = 'net_' + Date.now().toString(36)
    const colorIdx = this.groups.size % GROUP_COLORS.length
    const now = new Date().toISOString()
    const group: NetworkGroup = {
      id, name: data.name, parentId: data.parentId, level: data.level,
      description: data.description || '',
      deviceIds: [], color: GROUP_COLORS[colorIdx],
      createdAt: now, updatedAt: now,
    }
    this.groups.set(id, group)
    this.save()
    return group
  }

  update(id: string, data: Partial<Pick<NetworkGroup, 'name' | 'description' | 'parentId' | 'level' | 'color'>>): NetworkGroup | null {
    const group = this.groups.get(id)
    if (!group) return null
    if (data.name !== undefined) group.name = data.name
    if (data.description !== undefined) group.description = data.description
    if (data.parentId !== undefined) group.parentId = data.parentId
    if (data.level !== undefined) group.level = data.level
    if (data.color !== undefined) group.color = data.color
    group.updatedAt = new Date().toISOString()
    this.save()
    return group
  }

  delete(id: string): boolean {
    // 子分组移到父级
    const group = this.groups.get(id)
    if (!group) return false
    for (const child of this.children(id)) {
      child.parentId = group.parentId
    }
    // 移除设备关联
    for (const devId of group.deviceIds) {
      const dev = this.deviceSvc.get(devId)
      if (dev) dev.networkGroupId = null
    }
    this.groups.delete(id)
    this.save()
    return true
  }

  /** 将设备加入分组 */
  addDevice(groupId: string, deviceId: string): boolean {
    const group = this.groups.get(groupId)
    if (!group) return false
    // 先从其他分组移除
    for (const g of this.groups.values()) {
      const idx = g.deviceIds.indexOf(deviceId)
      if (idx !== -1) g.deviceIds.splice(idx, 1)
    }
    if (!group.deviceIds.includes(deviceId)) group.deviceIds.push(deviceId)
    // 更新设备的 networkGroupId
    const dev = this.deviceSvc.get(deviceId)
    if (dev) dev.networkGroupId = groupId
    group.updatedAt = new Date().toISOString()
    this.save()
    return true
  }

  /** 从分组移除设备 */
  removeDevice(groupId: string, deviceId: string): boolean {
    const group = this.groups.get(groupId)
    if (!group) return false
    const idx = group.deviceIds.indexOf(deviceId)
    if (idx !== -1) group.deviceIds.splice(idx, 1)
    const dev = this.deviceSvc.get(deviceId)
    if (dev) dev.networkGroupId = null
    group.updatedAt = new Date().toISOString()
    this.save()
    return true
  }

  // ==================== 统计与拓扑 ====================

  /** 递归构建网络分组统计树 */
  getStatsTree(): NetworkGroupStats[] {
    const buildNode = (group: NetworkGroup): NetworkGroupStats => {
      const devices = group.deviceIds
        .map(id => this.deviceSvc.get(id))
        .filter(d => d != null)
      return {
        id: group.id,
        name: group.name,
        level: group.level,
        deviceCount: devices.length,
        onlineDevices: devices.filter(d => d.status === 'online').length,
        totalChannels: devices.reduce((s, d) => s + d.channels.filter(c => c.enabled).length, 0),
        totalPower: 0,  // 由前端根据实时数据计算
        children: this.children(group.id).map(child => buildNode(child)),
      }
    }
    return this.roots().map(r => buildNode(r))
  }

  /** 生成拓扑图数据 (ECharts graph format) */
  getTopologyData(): {
    nodes: { id: string; name: string; category: number; symbolSize: number; value: string }[]
    links: { source: string; target: string }[]
    categories: { name: string }[]
  } {
    const categories = [
      { name: '系统' }, { name: '区域' }, { name: '楼栋' },
      { name: '楼层' }, { name: '房间' }, { name: '自定义' },
      { name: '在线设备' }, { name: '离线设备' }, { name: '未配置' }, { name: '通道' },
    ]
    const levelCat: Record<NetworkLevel, number> = { area: 1, building: 2, floor: 3, room: 4, custom: 5 }

    const nodes: any[] = [
      { id: 'root', name: '监控中心', category: 0, symbolSize: 55, value: '系统' },
    ]
    const links: any[] = []

    // 网络分组节点
    for (const g of this.groups.values()) {
      nodes.push({
        id: g.id, name: g.name, category: levelCat[g.level] ?? 5,
        symbolSize: 40, value: g.level,
      })
      links.push({ source: g.parentId ?? 'root', target: g.id })

      // 设备节点
      for (const devId of g.deviceIds) {
        const dev = this.deviceSvc.get(devId)
        if (!dev) continue
        const devCat = dev.configured ? (dev.status === 'online' ? 6 : 7) : 8
        nodes.push({
          id: dev.id, name: dev.name, category: devCat,
          symbolSize: 28, value: `${dev.channels.length}通道`,
        })
        links.push({ source: g.id, target: dev.id })

        // 通道节点 (只展示前4个)
        dev.channels.filter(ch => ch.enabled).slice(0, 4).forEach(ch => {
          const chId = `${dev.id}_ch${ch.index}`
          nodes.push({
            id: chId, name: ch.label, category: 9,
            symbolSize: 14, value: `${ch.ratedPower}W`,
          })
          links.push({ source: dev.id, target: chId })
        })
      }
    }

    // 未分组设备
    const ungroupedDevices = this.deviceSvc.list().filter(d =>
      !d.networkGroupId && d.id !== 'dev_000000000001')  // 排除已分组和演示设备内部判断
    for (const dev of ungroupedDevices) {
      const inAnyGroup = [...this.groups.values()].some(g => g.deviceIds.includes(dev.id))
      if (inAnyGroup) continue
      const devCat = dev.configured ? (dev.status === 'online' ? 6 : 7) : 8
      nodes.push({
        id: dev.id, name: dev.name, category: devCat,
        symbolSize: 28, value: `${dev.channels.length}通道`,
      })
      links.push({ source: 'root', target: dev.id })
    }

    return { nodes, links, categories }
  }
}
