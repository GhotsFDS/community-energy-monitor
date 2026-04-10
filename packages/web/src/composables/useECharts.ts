import { ref, onMounted, onUnmounted, type Ref } from 'vue'
import * as echarts from 'echarts'
import type { EChartsOption } from 'echarts'

/** 防抖函数 */
function debounce(fn: () => void, delay: number) {
  let timer: ReturnType<typeof setTimeout> | null = null
  return () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(fn, delay)
  }
}

/** 检测当前是否深色模式 */
function isDarkMode(): boolean {
  return document.documentElement.classList.contains('dark')
}

export function useECharts(containerRef: Ref<HTMLElement | null>) {
  let chart: echarts.ECharts | null = null
  let lastOption: EChartsOption | null = null
  let lastNotMerge = false

  function init() {
    if (!containerRef.value) return
    // 如果已有实例且主题不匹配，销毁重建
    if (chart) chart.dispose()
    chart = echarts.init(containerRef.value, isDarkMode() ? 'dark' : undefined, {
      renderer: 'canvas',
    })
    // 深色模式下设置透明背景（使用卡片背景色）
    if (isDarkMode()) {
      chart.setOption({ backgroundColor: 'transparent' })
    }
  }

  function setOption(option: EChartsOption, notMerge = false) {
    lastOption = option
    lastNotMerge = notMerge
    if (!chart) init()
    chart?.setOption(option, notMerge)
  }

  function resize() { chart?.resize() }

  /** 主题切换时重建图表 */
  function refreshTheme() {
    init()
    if (lastOption) chart?.setOption(lastOption, lastNotMerge)
  }

  // 窗口 resize 防抖 (200ms)
  const debouncedResize = debounce(resize, 200)

  // 监听侧边栏 transition 结束后 resize
  let sidebarEl: HTMLElement | null = null
  const onTransitionEnd = () => { resize() }

  // 监听 dark class 变化，自动切换 ECharts 主题
  let observer: MutationObserver | null = null

  onMounted(() => {
    init()
    window.addEventListener('resize', debouncedResize)
    window.addEventListener('orientationchange', debouncedResize)

    sidebarEl = document.querySelector('.app-sidebar')
    sidebarEl?.addEventListener('transitionend', onTransitionEnd)

    // 监听 html.dark class 变化
    observer = new MutationObserver(() => { refreshTheme() })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  })

  onUnmounted(() => {
    window.removeEventListener('resize', debouncedResize)
    window.removeEventListener('orientationchange', debouncedResize)
    sidebarEl?.removeEventListener('transitionend', onTransitionEnd)
    observer?.disconnect()
    chart?.dispose()
    chart = null
  })

  return { setOption, resize, init }
}
