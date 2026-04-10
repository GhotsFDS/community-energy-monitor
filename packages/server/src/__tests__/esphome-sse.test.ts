import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parsePingEvent, parseSensorStates, buildHeartbeatFromSSE } from '../utils/esphome-sse.js'

// 模拟真实 ESPHome SSE 数据 (使用 \r\n 换行，与实际设备一致)
const MOCK_SSE = [
  'retry: 30000\r\nid: 521599\r\nevent: ping\r\ndata: {"title":"Energy Meter 106860","comment":"","ota":true,"log":true,"lang":"en","uptime":521}',
  'event: state\r\ndata: {"name_id":"sensor/energy-meter WiFi","id":"sensor-energy-meter_wifi","domain":"sensor","name":"energy-meter WiFi","icon":"","entity_category":2,"value":-65,"state":"-65 dBm","uom":"dBm"}',
  'event: state\r\ndata: {"name_id":"sensor/Energy Meter WiFi %","id":"sensor-energy_meter_wifi__","domain":"sensor","name":"Energy Meter WiFi %","icon":"","entity_category":2,"value":70,"state":"70 %","uom":"%"}',
  'event: state\r\ndata: {"name_id":"sensor/Heap Free","id":"sensor-heap_free","domain":"sensor","name":"Heap Free","icon":"mdi:counter","entity_category":2,"value":102040,"state":"102040 B","uom":"B"}',
  'event: state\r\ndata: {"name_id":"sensor/Uptime","id":"sensor-uptime","domain":"sensor","name":"Uptime","icon":"mdi:timer-outline","entity_category":2,"value":183.351,"state":"183 s","uom":"s"}',
  'event: state\r\ndata: {"name_id":"sensor/Voltage 1","id":"sensor-voltage_1","domain":"sensor","name":"Voltage 1","icon":"","entity_category":0,"value":220.5,"state":"220.5 V","uom":"V"}',
  'event: state\r\ndata: {"name_id":"sensor/CT1 Amps","id":"sensor-ct1_amps","domain":"sensor","name":"CT1 Amps","icon":"","entity_category":0,"value":5.5,"state":"5.50 A","uom":"A"}',
  'event: state\r\ndata: {"name_id":"sensor/CT1 Watts","id":"sensor-ct1_watts","domain":"sensor","name":"CT1 Watts","icon":"","entity_category":0,"value":1100,"state":"1100.00 W","uom":"W"}',
  'event: state\r\ndata: {"name_id":"sensor/CT2 Amps","id":"sensor-ct2_amps","domain":"sensor","name":"CT2 Amps","icon":"","entity_category":0,"value":0.5,"state":"0.50 A","uom":"A"}',
  'event: state\r\ndata: {"name_id":"sensor/CT2 Watts","id":"sensor-ct2_watts","domain":"sensor","name":"CT2 Watts","icon":"","entity_category":0,"value":110,"state":"110.00 W","uom":"W"}',
  'event: state\r\ndata: {"name_id":"sensor/Frequency 1","id":"sensor-frequency_1","domain":"sensor","name":"Frequency 1","icon":"mdi:current-ac","entity_category":0,"value":50.01,"state":"50.0 Hz","uom":"Hz"}',
  'event: state\r\ndata: {"name_id":"sensor/Meter 1-3 Chip Temp","id":"sensor-meter_1-3_chip_temp","domain":"sensor","name":"Meter 1-3 Chip Temp","icon":"","entity_category":2,"value":35,"state":"35.0 °C","uom":"°C"}',
  'event: state\r\ndata: {"name_id":"text_sensor/CT1 Status","id":"text_sensor-ct1_status","domain":"text_sensor","name":"CT1 Status","icon":"","entity_category":0,"value":"Okay","state":"Okay"}',
].join('\r\n\r\n')

describe('ESPHome SSE 解析', () => {
  describe('parsePingEvent', () => {
    it('解析 ping 事件提取 title 和 uptime', () => {
      const ping = parsePingEvent(MOCK_SSE)
      assert.ok(ping)
      assert.equal(ping.title, 'Energy Meter 106860')
      assert.equal(ping.deviceId, 'energy-meter-106860')
      assert.equal(ping.uptime, 521)
    })

    it('空数据返回 null', () => {
      assert.equal(parsePingEvent(''), null)
    })

    it('无 ping 事件返回 null', () => {
      assert.equal(parsePingEvent('event: state\r\ndata: {}'), null)
    })
  })

  describe('parseSensorStates', () => {
    it('提取所有 sensor 类型状态', () => {
      const map = parseSensorStates(MOCK_SSE)
      assert.ok(map.size >= 8, `应至少有8个传感器，实际 ${map.size}`)
    })

    it('不提取 text_sensor 类型', () => {
      const map = parseSensorStates(MOCK_SSE)
      const textSensors = [...map.keys()].filter(k => k.includes('text_sensor'))
      assert.equal(textSensors.length, 0)
    })

    it('WiFi RSSI 值正确', () => {
      const map = parseSensorStates(MOCK_SSE)
      const wifi = [...map.entries()].find(([, v]) => v.name === 'energy-meter WiFi')
      assert.ok(wifi)
      assert.equal(wifi[1].value, -65)
    })

    it('CT 通道数据正确', () => {
      const map = parseSensorStates(MOCK_SSE)
      const ct1Watts = [...map.entries()].find(([, v]) => v.name === 'CT1 Watts')
      assert.ok(ct1Watts)
      assert.equal(ct1Watts[1].value, 1100)
    })
  })

  describe('buildHeartbeatFromSSE', () => {
    const MAC = 'B4:BF:E9:10:68:60'
    const IP = '192.168.5.216'

    it('构建完整心跳包', () => {
      const hb = buildHeartbeatFromSSE(MOCK_SSE, IP, MAC, 'ATM90E32AS_MAIN')
      assert.ok(hb)
      assert.equal(hb.ip, IP)
      assert.equal(hb.mac, MAC)
      assert.equal(hb.deviceId, 'energy-meter-106860')
      assert.equal(hb.firmware, 'esphome')
      assert.equal(hb.model, 'ATM90E32AS_MAIN')
    })

    it('WiFi RSSI 正确提取 (dBm, 非百分比)', () => {
      const hb = buildHeartbeatFromSSE(MOCK_SSE, IP, MAC, 'ATM90E32AS_MAIN')!
      assert.equal(hb.wifiRssi, -65)
    })

    it('Free Heap 正确提取', () => {
      const hb = buildHeartbeatFromSSE(MOCK_SSE, IP, MAC, 'ATM90E32AS_MAIN')!
      assert.equal(hb.freeHeap, 102040)
    })

    it('Uptime 使用 sensor 精确值 (非 ping 粗略值)', () => {
      const hb = buildHeartbeatFromSSE(MOCK_SSE, IP, MAC, 'ATM90E32AS_MAIN')!
      assert.equal(hb.uptime, 183)  // 183.351 → round → 183
    })

    it('电压和频率正确', () => {
      const hb = buildHeartbeatFromSSE(MOCK_SSE, IP, MAC, 'ATM90E32AS_MAIN')!
      assert.equal(hb.voltage, 220.5)
      assert.equal(hb.frequency, 50.01)
    })

    it('通道数据正确 (CT1/CT2)', () => {
      const hb = buildHeartbeatFromSSE(MOCK_SSE, IP, MAC, 'ATM90E32AS_MAIN')!
      assert.equal(hb.channels.length, 2)
      assert.equal(hb.channels[0].index, 0)
      assert.equal(hb.channels[0].power, 1100)
      assert.equal(hb.channels[0].current, 5.5)
      assert.equal(hb.channels[1].power, 110)
    })

    it('芯片温度正确', () => {
      const hb = buildHeartbeatFromSSE(MOCK_SSE, IP, MAC, 'ATM90E32AS_MAIN')!
      assert.equal(hb.chips.length, 1)
      assert.equal(hb.chips[0].temperature, 35)
    })

    it('空数据返回 null', () => {
      assert.equal(buildHeartbeatFromSSE('', '1.2.3.4', 'AA:BB:CC:DD:EE:FF', 'ATM90E32AS_MAIN'), null)
    })

    it('仅有 ping 无 sensor 时使用 ping 的 uptime', () => {
      const pingOnly = 'event: ping\r\ndata: {"title":"Test","uptime":999}'
      const hb = buildHeartbeatFromSSE(pingOnly, IP, MAC, 'ATM90E32AS_MAIN')
      assert.ok(hb)
      assert.equal(hb.uptime, 999)
      assert.equal(hb.channels.length, 0)
    })
  })
})
