<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Status } from '../types/domain'
import { formatDateInputValue } from '../utils/taskDate'
import { getTaskDueHint } from '../utils/enumLabels'
import { getTaskDueState, getTaskDueTone } from '../utils/taskDueState'

const props = defineProps<{ value: number; today: Date; dueStatus?: Status; compact?: boolean }>()
const { d, t } = useI18n()
const dueState = computed(() => getTaskDueState(props.value, props.today))
const tone = computed(() => props.dueStatus && getTaskDueTone(props.dueStatus, dueState.value))
const fullDate = computed(() => d(props.value, { year: 'numeric', month: 'long', day: 'numeric' }))
const displayDate = computed(() => props.compact && new Date(props.value).getFullYear() === props.today.getFullYear()
  ? d(props.value, { month: 'long', day: 'numeric' })
  : fullDate.value)
const label = computed(() => {
  const field = props.dueStatus ? t('common.dueDate') : t('common.plannedStartDate')
  const date = `${field} ${fullDate.value}`
  const hint = tone.value && getTaskDueHint(tone.value, dueState.value.dayCount)
  return hint ? `${date} · ${hint}` : date
})
</script>

<template>
  <time :datetime="formatDateInputValue(value)" :data-tone="tone" :title="label" :aria-label="label">{{ displayDate }}</time>
</template>

<style scoped>
time[data-tone='attention'] { color: var(--color-attention); }
time[data-tone='danger'] { color: var(--color-danger); font-weight: var(--font-weight-medium); }
</style>
