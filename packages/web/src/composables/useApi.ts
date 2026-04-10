import { isDemoMode } from '@/demo/index'
import { matchDemoApi } from '@/demo/mockData'

const BASE = ''  // 同源，通过 vite proxy 或 fastify-static

export async function api<T>(url: string, options?: RequestInit): Promise<T> {
  // Demo mode: return mock data without hitting backend
  if (isDemoMode()) {
    return matchDemoApi(url) as T
  }

  let res: Response
  try {
    res = await fetch(`${BASE}${url}`, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    })
  } catch (e) {
    console.error(`[API] 网络请求失败: ${url}`, e)
    throw new Error('网络连接失败，请检查服务器是否运行')
  }

  if (!res.ok) {
    // 尝试解析服务端返回的错误信息
    let detail = `HTTP ${res.status}`
    try {
      const body = await res.json()
      if (body.error) detail = body.error
      else if (body.message) detail = body.message
    } catch { /* 响应体非JSON，忽略 */ }
    console.warn(`[API] 请求失败: ${options?.method || 'GET'} ${url} → ${detail}`)
    throw new Error(detail)
  }

  return res.json()
}

export const apiGet = <T>(url: string) => api<T>(url)

export const apiPost = <T>(url: string, body: unknown) =>
  api<T>(url, { method: 'POST', body: JSON.stringify(body) })
