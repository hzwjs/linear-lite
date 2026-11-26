<script setup lang="ts">
import TaskStatusIcon from '../../components/TaskStatusIcon.vue'
import type { Status } from '../../types/domain'

withDefaults(defineProps<{ status: Status; size?: number }>(), { size: 18 })
</script>

<template>
  <TaskStatusIcon :status="status" :size="size" class="mobile-status-glyph" />
</template>
