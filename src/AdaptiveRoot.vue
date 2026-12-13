<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useProjectStore } from './store/projectStore'
import { useAuthStore } from './store/authStore'
import DesktopApp from './App.vue'
import { useRoute } from 'vue-router'

const route = useRoute()

const MobileApp = defineAsyncComponent(() => import('./mobile/MobileApp.vue'))
const mobileQuery = '(max-width: 1099px)'
const media = typeof window === 'undefined' ? null : window.matchMedia(mobileQuery)
const isMobile = ref(media?.matches ?? false)

function syncViewport(event?: MediaQueryListEvent) {
  isMobile.value = event?.matches ?? media?.matches ?? false
}

onMounted(() => {
  syncViewport()
  media?.addEventListener('change', syncViewport)
})

onBeforeUnmount(() => media?.removeEventListener('change', syncViewport))

// 手机独立页不经过 MobileApp，同样先解析账户的项目访问范围。
const projects = useProjectStore()
const auth = useAuthStore()
const standaloneMobile = computed(() => route.meta.standalone === true && isMobile.value)
watch([standaloneMobile, () => auth.jwtToken], ([standalone, token]) => {
  if (!standalone) return
  projects.resetSession()
  if (token) void projects.fetchProjects().catch(() => {})
}, { immediate: true })

const activeApp = computed(() => (isMobile.value ? MobileApp : DesktopApp))
</script>

<template>
  <router-view v-if="standaloneMobile" />
  <component v-else :is="activeApp" />
</template>
