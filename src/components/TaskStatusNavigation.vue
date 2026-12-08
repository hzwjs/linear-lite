<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { Status } from '../types/domain'
import { getStatusLabel } from '../utils/enumLabels'
import TaskStatusIcon from './TaskStatusIcon.vue'

defineProps<{
  statistics: { total: number; items: Array<{ status: Status; count: number }> }
  selectedStatuses: Status[]
  loading: boolean
}>()
defineEmits<{ select: [status: Status | null] }>()
const { t } = useI18n()
</script>

<template>
  <nav class="status-navigation" :aria-label="t('boardView.statusNavigation')" :aria-busy="loading">
    <button
      type="button"
      class="status-navigation-item status-navigation-total"
      :aria-pressed="selectedStatuses.length === 0"
      @click="$emit('select', null)"
    >
      <span>{{ t('boardView.allStatuses') }}</span>
      <span class="status-navigation-count">{{ statistics.total }}</span>
    </button>
    <span class="status-navigation-divider" aria-hidden="true" />
    <button
      v-for="item in statistics.items"
      :key="item.status"
      type="button"
      class="status-navigation-item"
      :aria-pressed="selectedStatuses.includes(item.status)"
      @click="$emit('select', item.status)"
    >
      <TaskStatusIcon :status="item.status" aria-hidden="true" />
      <span>{{ getStatusLabel(item.status) }}</span>
      <span class="status-navigation-count">{{ item.count }}</span>
    </button>
  </nav>
</template>

<style scoped>
.status-navigation {
  --status-nav-height: 42px;
  --status-nav-item-height: 30px;
  --status-nav-gap: 6px;
  --status-nav-inset: 18px;
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--status-nav-gap);
  min-height: var(--status-nav-height);
  padding-inline: var(--status-nav-inset);
  overflow-x: auto;
  border-bottom: none;
  background: transparent;
}
.status-navigation-item {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  min-height: var(--status-nav-item-height);
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: var(--font-size-caption);
  white-space: nowrap;
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast), border-color var(--transition-fast), box-shadow var(--transition-fast);
}
.status-navigation-item:hover { background: var(--color-bg-hover); color: var(--color-text-primary); }
.status-navigation-item[aria-pressed='true'] {
  background: var(--color-bg-elevated);
  border-color: var(--color-border-specular);
  box-shadow: var(--shadow-pill);
  color: var(--color-text-primary);
  font-weight: var(--font-weight-semibold);
}
.status-navigation-item:focus-visible {
  outline: 2px solid var(--color-focus-ring);
  outline-offset: 1px;
}
.status-navigation-count {
  min-width: 1ch;
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
}
.status-navigation-item[aria-pressed='true'] .status-navigation-count { color: inherit; }
.status-navigation-divider {
  align-self: center;
  flex: 0 0 1px;
  height: 16px;
  background: var(--color-border);
}
</style>
