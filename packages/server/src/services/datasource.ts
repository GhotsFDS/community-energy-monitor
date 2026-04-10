import type { RealtimePayload, HistoryData, DailyKwh, MonthlyStats } from '@cem/shared'

/** 数据源接口 — 策略模式 */
export interface DataSource {
  readRealtime(): Promise<RealtimePayload>
  readHistory(hours: number): Promise<HistoryData>
  readDailyKwh(days: number): Promise<DailyKwh[]>
  readMonthlyKwh(): Promise<MonthlyStats>
}
