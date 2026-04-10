import { ref } from 'vue'
import { CHANNEL_NAMES as DEFAULT_NAMES, CHANNEL_COLORS as DEFAULT_COLORS } from '@cem/shared'
import type { ChannelRegistryEntry } from '@cem/shared'
import { apiGet } from './useApi'
import { isDemoMode } from '@/demo/index'
import { mockChannelRegistry } from '@/demo/mockData'

/** 通道注册表 — 从后端动态加载 */
const channelNames = ref<string[]>([...DEFAULT_NAMES])
const channelColors = ref<string[]>([...DEFAULT_COLORS])
const channelRegistry = ref<ChannelRegistryEntry[]>([])

let _promise: Promise<void> | null = null

/** 从后端加载通道配置 (只加载一次) */
export function loadChannels(): Promise<void> {
  if (_promise) return _promise

  // Demo mode: use family channel config directly
  if (isDemoMode()) {
    const entries = mockChannelRegistry()
    channelRegistry.value = entries
    channelNames.value = entries.map(e => e.label)
    channelColors.value = entries.map(e => e.color)
    _promise = Promise.resolve()
    return _promise
  }

  _promise = apiGet<ChannelRegistryEntry[]>('/api/channels')
    .then(entries => {
      if (entries.length > 0) {
        channelRegistry.value = entries
        channelNames.value = entries.map(e => e.label)
        channelColors.value = entries.map(e => e.color)
      }
    })
    .catch((e) => {
      console.warn('[useChannels] 通道配置加载失败，使用默认值:', e.message)
      _promise = null  // 允许下次重试
    })
  return _promise
}

/** 强制重新加载 (设备配置变更后调用) */
export function reloadChannels(): Promise<void> {
  _promise = null
  return loadChannels()
}

export function useChannels() {
  return { channelNames, channelColors, channelRegistry, loadChannels, reloadChannels }
}
