/** 单回路实时数据 */
export interface ChannelData {
  name: string
  current: number
  power: number
  pf: number
}

/** 单设备实时数据 — 每个 ESP32 板上报一组 */
export interface DeviceRealtimeData {
  deviceId: string
  deviceName: string
  voltage: number         // 该设备的电压 (全板共用)
  frequency: number       // 该设备的频率
  chipTemps: number[]     // 芯片温度 (每颗 ATM90E32AS 一个)
  channels: ChannelData[] // 该设备的各通道数据
  totalPower: number      // 该设备总功率
}

/** 系统实时数据帧 — 包含所有设备 */
export interface RealtimePayload {
  timestamp: string
  devices: DeviceRealtimeData[]
  totalPower: number      // 全系统总功率
}

/** 历史数据 */
export interface HistoryData {
  time: string[]
  voltage: number[]
  channels: Record<string, number[]>
}

/** 每日用电量 */
export interface DailyKwh {
  date: string
  channels: Record<string, number>
  total: number
}

/** 月度用电统计 */
export interface MonthlyStats {
  channels: Record<string, number>
  total: number
  cost: number
}

/** 告警记录 */
export interface AlarmRecord {
  time: string
  level: '严重' | '警告' | '提示'
  type: string
  detail: string
}

/** 告警阈值配置 */
export interface AlarmConfig {
  overvoltage: number
  undervoltage: number
  overload: number
  lowPf: number
}

/** WebSocket 消息类型 */
export type WsMessage =
  | { type: 'realtime'; data: RealtimePayload }
  | { type: 'alarm'; data: AlarmRecord }
  | { type: 'connected'; data: { mode: string } }

/** 数据源模式 */
export type DataSourceMode = 'influxdb' | 'simulated'

/** 系统状态 */
export interface SystemStatus {
  mode: DataSourceMode
  uptime: number
  connectedClients: number
  lastUpdate: string
}

// ============================================================
//  硬件设备管理 — 数据模型
// ============================================================

/** 硬件型号 */
export type DeviceModel =
  | 'ATM90E32AS_MAIN'     // 主板 (2×ATM90E32AS, 6通道)
  | 'ATM90E32AS_ADDON'    // 扩展板 (2×ATM90E32AS, 6通道)
  | 'ATM90E26'            // 单相单通道模块
  | 'CUSTOM'              // 自定义

/** 设备在线状态 */
export type DeviceStatus = 'online' | 'offline' | 'pending' | 'error'

/** ATM90E32AS 计量芯片信息 */
export interface ChipInfo {
  id: number              // 芯片编号 (1/2)
  csPin: number           // SPI片选引脚
  channels: number        // 通道数 (通常 3)
  temperature: number     // 芯片温度 °C
}

/** 回路类型 */
export type CircuitType =
  | 'lighting'     // 照明
  | 'socket'       // 插座
  | 'air_cond'     // 空调
  | 'elevator'     // 电梯
  | 'kitchen'      // 厨房
  | 'water_heater' // 热水器
  | 'ev_charger'   // 充电桩
  | 'server'       // 服务器/机房
  | 'hvac'         // 暖通
  | 'motor'        // 动力
  | 'other'        // 其他

/** 设备通道配置 */
export interface DeviceChannel {
  index: number           // 通道索引 (0-based, 板内)
  label: string           // 用户自定义标签 (如 "1号楼照明")
  circuitType: CircuitType
  ratedPower: number      // 额定功率 (W)
  ctRatio: number         // 互感器变比 (如 100 表示 100A:50mA)
  phase: 'A' | 'B' | 'C' | 'single'  // 相位 (三相或单相)
  enabled: boolean        // 是否启用
  location: string        // 安装位置描述
}

/** 硬件设备心跳包 — ESP32 上报 */
export interface DeviceHeartbeat {
  deviceId: string        // ESPHome 设备名
  mac: string             // MAC 地址
  ip: string              // 当前 IP
  firmware: string        // 固件版本
  board: string           // 开发板型号 (esp32dev)
  model: DeviceModel      // 硬件型号
  uptime: number          // 运行时长 (秒)
  freeHeap: number        // 剩余堆内存 (bytes)
  wifiRssi: number        // WiFi信号 (dBm)
  chips: ChipInfo[]       // 计量芯片列表
  voltage: number
  frequency: number
  channels: {
    index: number
    power: number
    current: number
    pf: number
    energy: number        // 累计 kWh
  }[]
}

/** 设备注册信息 — 系统存储 */
export interface DeviceInfo {
  id: string              // 唯一ID (基于 MAC 生成)
  deviceId: string        // ESPHome 设备名
  name: string            // 用户自定义设备名
  mac: string
  ip: string
  model: DeviceModel
  firmware: string
  board: string
  status: DeviceStatus
  lastSeen: string        // ISO 时间戳
  wifiRssi: number
  freeHeap: number
  uptime: number
  location: string        // 安装位置
  tags: string[]          // 自定义标签 (如 ["A栋", "配电间"])
  networkGroupId: string | null  // 所属网络分组 (null = 未分组)
  channels: DeviceChannel[]
  configured: boolean       // 用户是否已在 Web UI 完成配置
  apHidden?: boolean        // 是否隐藏 AP 热点 (STA连接后关闭AP)
  createdAt: string
  updatedAt: string
}

/** 设备预设方案 */
export interface DevicePreset {
  id: string
  name: string            // 方案名
  description: string
  targetUser: 'personal' | 'community' | 'commercial'  // 适用场景
  model: DeviceModel
  boardCount: number      // 需要的板卡数
  channelCount: number
  channels: Omit<DeviceChannel, 'index'>[]  // 预设通道配置
  icon: string
}

/** 设备接入向导状态 */
export interface OnboardingState {
  step: 'scan' | 'select_preset' | 'configure' | 'verify' | 'done'
  deviceId?: string
  presetId?: string
}

/** 数据接入协议 */
export type IntegrationProtocol = 'esphome_native' | 'mqtt' | 'http_push' | 'influxdb'

/** 通道注册表项 — /api/channels 返回 */
export interface ChannelRegistryEntry {
  id: string              // deviceId:index
  deviceId: string
  deviceName: string
  index: number
  label: string           // 用户设置的通道标签
  color: string           // 自动分配的颜色
  circuitType: CircuitType
  ratedPower: number
  ctRatio: number
  enabled: boolean
}

/** 数据接入配置 */
export interface IntegrationConfig {
  protocol: IntegrationProtocol
  // ESPHome Native API
  esphomeHost?: string
  esphomePort?: number     // 默认 6053
  esphomePassword?: string
  // MQTT
  mqttBroker?: string
  mqttPort?: number        // 默认 1883
  mqttTopic?: string       // 默认 homeassistant/sensor/{device_id}/#
  mqttUsername?: string
  mqttPassword?: string
  // HTTP Push
  pushSecret?: string      // 设备上报密钥
  // InfluxDB (已有)
  influxHost?: string
  influxPort?: number
  influxDatabase?: string
  influxUsername?: string
  influxPassword?: string
}

// ============================================================
//  网络分组 — 多层拓扑管理
// ============================================================

/** 网络层级类型 */
export type NetworkLevel = 'area' | 'building' | 'floor' | 'room' | 'custom'

/** 网络分组 */
export interface NetworkGroup {
  id: string
  name: string              // 如 "A栋"、"B栋1层"
  parentId: string | null   // 父分组 (null = 顶层)
  level: NetworkLevel
  description: string
  deviceIds: string[]       // 分组内的设备ID列表
  color: string             // 拓扑图颜色
  createdAt: string
  updatedAt: string
}

/** 网络分组统计 */
export interface NetworkGroupStats {
  id: string
  name: string
  level: NetworkLevel
  deviceCount: number
  onlineDevices: number
  totalChannels: number
  totalPower: number        // 实时总功率
  children: NetworkGroupStats[]
}

// ============================================================
//  网络设备发现
// ============================================================

/** 子网扫描发现的设备 */
export interface DiscoveredDevice {
  ip: string
  mac: string               // 从 ARP 表获取, 未知时为 "未知"
  title: string             // ESPHome 设备标题
  deviceId: string          // 从标题推导的设备ID
  uptime: number
  channels: number          // 检测到的通道数
  alreadyRegistered: boolean
}

/** 子网扫描状态 */
export interface ScanStatus {
  scanning: boolean
  progress: number          // 0-100
  found: DiscoveredDevice[]
  scannedCount: number
  totalCount: number
  startedAt: string | null
  error: string | null
}
