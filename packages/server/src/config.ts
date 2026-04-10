import 'dotenv/config'

export const config = {
  port: parseInt(process.env.PORT || '3000'),
  influx: {
    host: process.env.INFLUX_HOST || 'localhost',
    port: parseInt(process.env.INFLUX_PORT || '8086'),
    database: process.env.INFLUX_DATABASE || 'homeassistant',
    username: process.env.INFLUX_USERNAME || 'homeassistant',
    password: process.env.INFLUX_PASSWORD || '',
  },
  dataSource: (process.env.DATA_SOURCE || 'simulated') as 'influxdb' | 'simulated',
  realtimeInterval: parseInt(process.env.REALTIME_INTERVAL || '2000'),
}
