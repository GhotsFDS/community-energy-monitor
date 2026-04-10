import type { DevicePreset, CircuitType, DeviceModel, DeviceChannel } from './types.js'

/** 监测通道配置 — 动态取自 DeviceService，此处为默认值 */
export const CHANNEL_COUNT = 6

export const CHANNEL_NAMES = [
  '1号楼照明', '1号楼插座', '2号楼照明',
  '2号楼插座', '公共区域照明', '电梯',
] as const

export const CHANNEL_COLORS = [
  '#E74C3C', '#3498DB', '#2ECC71',
  '#F39C12', '#9B59B6', '#1ABC9C',
  '#E67E22', '#8E44AD', '#16A085',
  '#D35400', '#2980B9', '#27AE60',
  '#C0392B', '#7F8C8D', '#F1C40F',
  '#2C3E50', '#1ABC9C', '#E74C3C',
] as const

/** 阶梯电价 */
export const TIER_PRICING = {
  tier1: { limit: 200, price: 0.52 },
  tier2: { limit: 400, price: 0.55 },
  tier3: { price: 0.68 },
} as const

/** 默认告警阈值 */
export const DEFAULT_ALARM_CONFIG = {
  overvoltage: 253,
  undervoltage: 198,
  overload: 5000,
  lowPf: 0.85,
} as const

/** 计算阶梯电费 */
export function calcTieredCost(kwh: number): number {
  const { tier1, tier2, tier3 } = TIER_PRICING
  if (kwh <= tier1.limit) {
    return +(kwh * tier1.price).toFixed(2)
  } else if (kwh <= tier2.limit) {
    return +(tier1.limit * tier1.price + (kwh - tier1.limit) * tier2.price).toFixed(2)
  } else {
    return +(
      tier1.limit * tier1.price +
      (tier2.limit - tier1.limit) * tier2.price +
      (kwh - tier2.limit) * tier3.price
    ).toFixed(2)
  }
}

// ============================================================
//  硬件接入常量
// ============================================================

/** 回路类型中文映射 */
export const CIRCUIT_TYPE_LABELS: Record<CircuitType, string> = {
  lighting: '照明',
  socket: '插座',
  air_cond: '空调',
  elevator: '电梯',
  kitchen: '厨房',
  water_heater: '热水器',
  ev_charger: '充电桩',
  server: '服务器/机房',
  hvac: '暖通空调',
  motor: '动力设备',
  other: '其他',
}

/** 回路类型图标 */
export const CIRCUIT_TYPE_ICONS: Record<CircuitType, string> = {
  lighting: 'L',
  socket: 'S',
  air_cond: 'AC',
  elevator: 'EL',
  kitchen: 'KT',
  water_heater: 'WH',
  ev_charger: 'EV',
  server: 'SV',
  hvac: 'HV',
  motor: 'MT',
  other: '-',
}

/** 设备型号信息 */
export const DEVICE_MODEL_INFO: Record<DeviceModel, {
  name: string
  description: string
  maxChannels: number
  chipCount: number
  spiPins: { mosi: number; miso: number; clk: number }
}> = {
  ATM90E32AS_MAIN: {
    name: 'ATM90E32AS 主板',
    description: '2颗ATM90E32AS计量芯片，6通道电流+1路电压+频率检测',
    maxChannels: 6,
    chipCount: 2,
    spiPins: { mosi: 23, miso: 19, clk: 18 },
  },
  ATM90E32AS_ADDON: {
    name: 'ATM90E32AS 扩展板',
    description: '2颗ATM90E32AS计量芯片，6通道电流扩展',
    maxChannels: 6,
    chipCount: 2,
    spiPins: { mosi: 23, miso: 19, clk: 18 },
  },
  ATM90E26: {
    name: 'ATM90E26 单通道',
    description: '单相单通道计量模块，适用于简单场景',
    maxChannels: 1,
    chipCount: 1,
    spiPins: { mosi: 23, miso: 19, clk: 18 },
  },
  CUSTOM: {
    name: '自定义设备',
    description: '用户自定义硬件，需手动配置通道映射',
    maxChannels: 18,
    chipCount: 0,
    spiPins: { mosi: 0, miso: 0, clk: 0 },
  },
}

/** 默认通道模板 */
function ch(label: string, type: CircuitType, rated: number, ct = 100): Omit<DeviceChannel, 'index'> {
  return { label, circuitType: type, ratedPower: rated, ctRatio: ct, phase: 'single', enabled: true, location: '' }
}

/** 设备预设方案 */
export const DEVICE_PRESETS: DevicePreset[] = [
  {
    id: 'personal_basic',
    name: '家庭基础版',
    description: '适用于普通家庭，监测3个主要回路：照明、插座、空调',
    targetUser: 'personal',
    model: 'ATM90E32AS_MAIN',
    boardCount: 1,
    channelCount: 3,
    channels: [
      ch('家庭照明', 'lighting', 1000),
      ch('家庭插座', 'socket', 2500),
      ch('空调', 'air_cond', 3500, 50),
    ],
    icon: '',
  },
  {
    id: 'personal_full',
    name: '家庭全屋版',
    description: '适用于大户型/别墅，监测6个回路覆盖全屋用电',
    targetUser: 'personal',
    model: 'ATM90E32AS_MAIN',
    boardCount: 1,
    channelCount: 6,
    channels: [
      ch('客厅照明', 'lighting', 500),
      ch('客厅插座', 'socket', 2000),
      ch('厨房', 'kitchen', 4000, 50),
      ch('卫生间', 'water_heater', 3000, 50),
      ch('卧室空调', 'air_cond', 3500, 50),
      ch('其他设备', 'other', 1500),
    ],
    icon: '',
  },
  {
    id: 'community_standard',
    name: '小型社区标准版',
    description: '适用于小型社区/楼宇，监测6个公共回路',
    targetUser: 'community',
    model: 'ATM90E32AS_MAIN',
    boardCount: 1,
    channelCount: 6,
    channels: [
      ch('1号楼照明', 'lighting', 800),
      ch('1号楼插座', 'socket', 1500),
      ch('2号楼照明', 'lighting', 200),
      ch('2号楼插座', 'socket', 350),
      ch('公共区域照明', 'lighting', 2200),
      ch('电梯', 'elevator', 5000, 200),
    ],
    icon: '',
  },
  {
    id: 'community_extended',
    name: '社区扩展版',
    description: '适用于中型社区，双板12通道覆盖多栋楼宇',
    targetUser: 'community',
    model: 'ATM90E32AS_MAIN',
    boardCount: 2,
    channelCount: 12,
    channels: [
      ch('A栋照明', 'lighting', 1000),
      ch('A栋插座', 'socket', 2000),
      ch('B栋照明', 'lighting', 1000),
      ch('B栋插座', 'socket', 2000),
      ch('公共照明', 'lighting', 3000),
      ch('电梯A', 'elevator', 5000, 200),
      ch('C栋照明', 'lighting', 1000),
      ch('C栋插座', 'socket', 2000),
      ch('地下车库', 'lighting', 2000),
      ch('消防设备', 'motor', 3000, 200),
      ch('充电桩', 'ev_charger', 7000, 200),
      ch('电梯B', 'elevator', 5000, 200),
    ],
    icon: '',
  },
  {
    id: 'community_full',
    name: '社区旗舰版',
    description: '适用于大型社区，三板18通道全覆盖',
    targetUser: 'community',
    model: 'ATM90E32AS_MAIN',
    boardCount: 3,
    channelCount: 18,
    channels: [
      ch('A栋照明', 'lighting', 1000), ch('A栋插座', 'socket', 2000), ch('A栋空调', 'air_cond', 5000, 200),
      ch('B栋照明', 'lighting', 1000), ch('B栋插座', 'socket', 2000), ch('B栋空调', 'air_cond', 5000, 200),
      ch('C栋照明', 'lighting', 1000), ch('C栋插座', 'socket', 2000), ch('C栋空调', 'air_cond', 5000, 200),
      ch('公共照明', 'lighting', 3000), ch('地下车库', 'lighting', 2000), ch('电梯群', 'elevator', 15000, 200),
      ch('消防系统', 'motor', 5000, 200), ch('水泵', 'motor', 3000, 200), ch('充电桩', 'ev_charger', 7000, 200),
      ch('监控安防', 'server', 500), ch('景观照明', 'lighting', 2000), ch('备用', 'other', 1000),
    ],
    icon: '',
  },
  {
    id: 'commercial_office',
    name: '商业办公版',
    description: '适用于写字楼/办公室，监测IT设备、空调、照明等',
    targetUser: 'commercial',
    model: 'ATM90E32AS_MAIN',
    boardCount: 1,
    channelCount: 6,
    channels: [
      ch('办公照明', 'lighting', 2000),
      ch('办公插座', 'socket', 3000),
      ch('服务器间', 'server', 5000, 200),
      ch('中央空调', 'hvac', 10000, 200),
      ch('UPS电源', 'other', 3000, 200),
      ch('其他', 'other', 1000),
    ],
    icon: '',
  },
]

/** 常用 CT 变比选项 */
export const CT_RATIO_OPTIONS = [
  { value: 20, label: '20A (小型设备)' },
  { value: 50, label: '50A (家用)' },
  { value: 100, label: '100A (标准)' },
  { value: 150, label: '150A' },
  { value: 200, label: '200A (大功率)' },
  { value: 400, label: '400A (工业)' },
  { value: 600, label: '600A (工业重载)' },
]

/** 支持的 SPI 片选引脚 */
export const CS_PIN_OPTIONS = [5, 4, 0, 16, 27, 17, 15, 2, 13, 14]

/** 设备接入协议描述 */
export const PROTOCOL_INFO = {
  esphome_native: {
    name: 'ESPHome Native API',
    description: '通过 ESPHome 原生协议直连 (TCP:6053)',
    port: 6053,
  },
  mqtt: {
    name: 'MQTT',
    description: '通过 MQTT 消息队列接入 (支持 Mosquitto/EMQX)',
    port: 1883,
  },
  http_push: {
    name: 'HTTP 主动上报',
    description: '设备定期 POST 数据到后端接口',
    port: 3000,
  },
  influxdb: {
    name: 'InfluxDB',
    description: '通过 Home Assistant → InfluxDB 间接接入',
    port: 8086,
  },
} as const
