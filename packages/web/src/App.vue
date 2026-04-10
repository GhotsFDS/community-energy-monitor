<script setup lang="ts">
import { ref, reactive, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { routes } from './router/index'
import { useRealtimeStore } from './stores/realtime'
import { apiPost } from './composables/useApi'
import { isDemoMode } from './demo/index'

const route = useRoute()
const store = useRealtimeStore()
const demoMode = isDemoMode()

onMounted(() => { store.connect() })

// 深色模式
const isDark = ref(localStorage.getItem('cem-theme') === 'dark')
function applyTheme() { document.documentElement.classList.toggle('dark', isDark.value) }
function toggleDark() {
  isDark.value = !isDark.value
  localStorage.setItem('cem-theme', isDark.value ? 'dark' : 'light')
  applyTheme()
}
onMounted(() => { applyTheme() })

// 移动端侧边栏控制
const sidebarOpen = ref(false)
function toggleSidebar() { sidebarOpen.value = !sidebarOpen.value }
function closeSidebar() { sidebarOpen.value = false }
// 路由切换时自动关闭侧边栏
watch(() => route.path, () => { sidebarOpen.value = false })

const navRoutes = routes.filter(r => r.meta)

const showDbDialog = ref(false)
const connecting = ref(false)
const dbForm = reactive({
  host: 'localhost', port: '8086', database: 'homeassistant',
  username: 'homeassistant', password: 'energy_monitor_2025',
})

async function connectDb() {
  connecting.value = true
  try {
    const res = await apiPost<{ status: string; message: string }>('/api/system/datasource', {
      mode: 'influxdb', ...dbForm, port: parseInt(dbForm.port),
    })
    if (res.status === 'ok') {
      ElMessage.success(res.message)
      store.dataSourceMode = 'influxdb'
      showDbDialog.value = false
    } else {
      ElMessage.error(res.message)
    }
  } catch (e: any) {
    ElMessage.error(`连接失败: ${e.message}`)
  }
  connecting.value = false
}

async function switchSimulated() {
  await apiPost('/api/system/datasource', { mode: 'simulated' })
  store.dataSourceMode = 'simulated'
  ElMessage.success('已切换到模拟数据')
}
</script>

<template>
  <div class="app-layout">
    <!-- 移动端遮罩 -->
    <div v-if="sidebarOpen" class="sidebar-overlay" @click="closeSidebar"></div>
    <!-- 侧边栏 -->
    <aside class="app-sidebar" :class="{ open: sidebarOpen }">
      <div class="logo">
        <div class="logo-icon">CEM</div>
        <div class="logo-title">社区用电可视化<br>管理系统</div>
        <div class="logo-sub">Community Energy Monitor</div>
      </div>
      <nav class="nav-menu">
        <router-link
          v-for="r in navRoutes" :key="r.path"
          :to="r.path"
          class="nav-item"
          :class="{ active: route.path === r.path }"
        >
          <span class="nav-icon">{{ r.meta?.icon }}</span>
          <span class="nav-label">{{ r.meta?.title }}</span>
        </router-link>
      </nav>
      <div class="sidebar-footer">
        毕业设计作品 v1.0
      </div>
    </aside>

    <!-- 主区域 -->
    <main class="app-main">
      <header class="app-header">
        <div style="display:flex;align-items:center;gap:8px">
          <button class="mobile-hamburger" @click="toggleSidebar">|||</button>
          <div class="header-title">{{ route.meta?.title || '首页' }}</div>
        </div>
        <div class="header-right">
          <span>
            <span class="status-dot" :class="store.wsConnected ? 'online' : 'offline'"></span>
            <span class="status-text">{{ store.wsConnected ? '已连接' : '已断开' }}</span>
          </span>
          <el-tag v-if="!demoMode" size="small" :type="store.dataSourceMode === 'simulated' ? 'warning' : 'success'">
            {{ store.dataSourceMode === 'simulated' ? '模拟数据' : 'InfluxDB' }}
          </el-tag>
          <el-tooltip :content="isDark ? '切换亮色模式' : '切换深色模式'" placement="bottom">
            <button class="theme-toggle" @click="toggleDark">{{ isDark ? 'Light' : 'Dark' }}</button>
          </el-tooltip>
          <el-dropdown v-if="!demoMode" trigger="click">
            <el-button size="small">数据源</el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item @click="switchSimulated">模拟数据</el-dropdown-item>
                <el-dropdown-item @click="showDbDialog = true">连接 InfluxDB</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </header>
      <div class="app-content">
        <router-view />
      </div>
    </main>

    <!-- InfluxDB 连接对话框 -->
    <el-dialog v-model="showDbDialog" title="连接 InfluxDB" width="420px">
      <el-form label-width="80px" size="default">
        <el-form-item label="主机"><el-input v-model="dbForm.host" /></el-form-item>
        <el-form-item label="端口"><el-input v-model="dbForm.port" /></el-form-item>
        <el-form-item label="数据库"><el-input v-model="dbForm.database" /></el-form-item>
        <el-form-item label="用户名"><el-input v-model="dbForm.username" /></el-form-item>
        <el-form-item label="密码"><el-input v-model="dbForm.password" type="password" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showDbDialog = false">取消</el-button>
        <el-button type="primary" @click="connectDb" :loading="connecting">连接</el-button>
      </template>
    </el-dialog>
  </div>
</template>
