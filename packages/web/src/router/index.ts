import { createRouter, createWebHistory } from 'vue-router'

export const routes = [
  { path: '/', redirect: '/realtime' },
  { path: '/realtime', name: 'realtime', component: () => import('@/views/RealtimeView.vue'), meta: { title: '实时监控', icon: '' } },
  { path: '/history', name: 'history', component: () => import('@/views/HistoryView.vue'), meta: { title: '历史趋势', icon: '' } },
  { path: '/alarm', name: 'alarm', component: () => import('@/views/AlarmView.vue'), meta: { title: '告警管理', icon: '' } },
  { path: '/statistics', name: 'statistics', component: () => import('@/views/StatisticsView.vue'), meta: { title: '用电统计', icon: '' } },
  { path: '/compare', name: 'compare', component: () => import('@/views/CompareView.vue'), meta: { title: '多回路对比', icon: '' } },
  { path: '/devices', name: 'devices', component: () => import('@/views/DeviceView.vue'), meta: { title: '设备管理', icon: '' } },
]

export const router = createRouter({
  history: createWebHistory(),
  routes,
})
