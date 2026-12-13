<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { Check, Search, UserRound, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { AssigneeOption, Task } from '../../types/domain'
import { getAvatarColorByUsername, getInitials } from '../../utils/avatar'

type AssigneeValue = Task['assignees']

const props = withDefaults(
  defineProps<{
    modelValue: AssigneeValue
    assignees: AssigneeOption[]
    placeholder?: string
    ariaLabel?: string
    triggerClass?: string
    disabled?: boolean
    variant?: 'default' | 'compact'
    triggerMode?: 'full' | 'avatar'
  }>(),
  {
    placeholder: '',
    ariaLabel: '',
    triggerClass: '',
    disabled: false,
    variant: 'default',
    triggerMode: 'full'
  }
)

const emit = defineEmits<{
  'update:modelValue': [value: AssigneeValue]
  'open-change': [open: boolean]
}>()

const { t } = useI18n()
const rootRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLButtonElement | null>(null)
const popoverRef = ref<HTMLElement | null>(null)
const optionsRef = ref<HTMLElement | null>(null)
const searchInputRef = ref<HTMLInputElement | null>(null)
const isOpen = ref(false)
const query = ref('')
const highlightedIndex = ref(0)
const popoverStyle = ref({ top: '0px', left: '0px' })
const listboxId = `${useId()}-assignee-listbox`
const selectedByKey = computed(() => new Map(props.modelValue.map((assignee) => [assignee.key, assignee])))
const optionsByKey = computed(() => new Map(props.assignees.map((assignee) => [assignee.key, assignee])))
const displayLabel = computed(() => props.modelValue.length > 0
  ? props.modelValue.map((assignee) => assignee.name).join(', ')
  : props.placeholder || t('common.unassigned'))
const visibleAvatars = computed(() => props.modelValue.slice(0, props.triggerMode === 'avatar' ? 2 : 1).map((assignee) => ({
  ...assignee,
  avatarUrl: optionsByKey.value.get(assignee.key)?.avatarUrl
})))
const hiddenAvatarCount = computed(() => props.modelValue.length - visibleAvatars.value.length)

const allOptions = computed<AssigneeOption[]>(() => {
  const directoryOptions = props.assignees.flatMap((option) => {
    const selected = selectedByKey.value.get(option.key)
    if (selected) return [{ ...option, name: selected.name }]
    return option.principalType === 'agent' ? [] : [option]
  })
  // A task may retain an assignment whose member is no longer in the project directory.
  const existingOnly = props.modelValue.filter(({ key }) => !optionsByKey.value.has(key))
    .map((assignee) => ({
      ...assignee,
      principalType: assignee.key.startsWith('external:') ? 'external' as const : undefined
    }))
  return [
    { key: '', name: t('common.unassigned') },
    ...directoryOptions,
    ...existingOnly
  ]
})

const visibleOptions = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase()
  if (!keyword) return allOptions.value
  return allOptions.value.filter((option) => option.name.toLocaleLowerCase().includes(keyword))
})

const showUnassignedDivider = computed(() => !query.value.trim() && visibleOptions.value.length > 1)

function optionIsSelected(option: AssigneeOption): boolean {
  return option.key === '' ? props.modelValue.length === 0 : selectedByKey.value.has(option.key)
}

function avatarStyle(assignee?: AssigneeOption): { background: string; color: string } | undefined {
  return assignee && assignee.key !== '' && !assignee.key.startsWith('external:')
    ? getAvatarColorByUsername(assignee.name)
    : undefined
}

function avatarInitial(label: string): string {
  return getInitials(label)
}

function clearQuery() {
  query.value = ''
  nextTick(() => searchInputRef.value?.focus())
}

function scrollHighlightedIntoView() {
  const optionButtons = optionsRef.value?.querySelectorAll<HTMLButtonElement>('.assignee-option')
  const activeButton = optionButtons?.[highlightedIndex.value]
  if (activeButton && typeof activeButton.scrollIntoView === 'function') {
    activeButton.scrollIntoView({ block: 'nearest' })
  }
}

function syncHighlight() {
  const selectedIndex = visibleOptions.value.findIndex(optionIsSelected)
  highlightedIndex.value = selectedIndex >= 0 ? selectedIndex : 0
}

function updatePopoverPosition() {
  if (!isOpen.value || !triggerRef.value || !popoverRef.value) return
  const triggerRect = triggerRef.value.getBoundingClientRect()
  const popoverRect = popoverRef.value.getBoundingClientRect()
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  const inset = 8
  const gap = 6
  const width = popoverRect.width || 252
  const height = popoverRect.height || 296
  let left = triggerRect.left
  let top = triggerRect.bottom + gap

  if (left + width > viewportWidth - inset) left = triggerRect.right - width
  if (top + height > viewportHeight - inset && triggerRect.top > height + inset) {
    top = triggerRect.top - height - gap
  }

  popoverStyle.value = {
    left: `${Math.max(inset, Math.min(left, viewportWidth - width - inset))}px`,
    top: `${Math.max(inset, Math.min(top, viewportHeight - height - inset))}px`
  }
}

async function open() {
  if (props.disabled || isOpen.value) return
  query.value = ''
  isOpen.value = true
  emit('open-change', true)
  nextTick(() => {
    syncHighlight()
    updatePopoverPosition()
    scrollHighlightedIntoView()
    searchInputRef.value?.focus()
  })
}

function close(options?: { restoreFocus?: boolean }) {
  if (!isOpen.value) return
  isOpen.value = false
  query.value = ''
  emit('open-change', false)
  if (options?.restoreFocus) nextTick(() => triggerRef.value?.focus())
}

function selectOption(option: AssigneeOption) {
  if (option.key === '') {
    if (props.modelValue.length > 0) emit('update:modelValue', [])
    return
  }
  emit('update:modelValue', optionIsSelected(option)
    ? props.modelValue.filter((assignee) => assignee.key !== option.key)
    : [...props.modelValue, { key: option.key, name: option.name }])
}

function moveHighlight(delta: number) {
  const lastIndex = visibleOptions.value.length - 1
  if (lastIndex < 0) return
  highlightedIndex.value = Math.min(Math.max(highlightedIndex.value + delta, 0), lastIndex)
  nextTick(scrollHighlightedIntoView)
}

function onTriggerKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
    event.preventDefault()
    open()
  }
}

function onSearchKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    moveHighlight(1)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    moveHighlight(-1)
    return
  }
  if (event.key === 'Enter') {
    const option = visibleOptions.value[highlightedIndex.value]
    if (!option) return
    event.preventDefault()
    selectOption(option)
  }
}

function handlePointerDown(event: MouseEvent) {
  const target = event.target as Node
  if (!isOpen.value || rootRef.value?.contains(target) || popoverRef.value?.contains(target)) return
  close()
}

function handleViewportChange() {
  if (isOpen.value) updatePopoverPosition()
}

watch(query, syncHighlight)

onMounted(() => {
  document.addEventListener('mousedown', handlePointerDown)
  window.addEventListener('resize', handleViewportChange)
  window.addEventListener('scroll', handleViewportChange, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', handlePointerDown)
  window.removeEventListener('resize', handleViewportChange)
  window.removeEventListener('scroll', handleViewportChange, true)
})
</script>

<template>
  <div
    ref="rootRef"
    class="assignee-select"
    :class="[
      `assignee-select--${variant}`,
      `assignee-select--${triggerMode}`,
      { 'assignee-select--open': isOpen }
    ]"
  >
    <button
      ref="triggerRef"
      type="button"
      class="assignee-trigger"
      :class="triggerClass"
      :disabled="disabled"
      :aria-label="`${ariaLabel || t('common.assignee')}: ${displayLabel}`"
      :aria-expanded="isOpen"
      aria-haspopup="listbox"
      :aria-controls="listboxId"
      :title="displayLabel"
      @click="isOpen ? close() : open()"
      @keydown="onTriggerKeydown"
    >
      <span v-if="visibleAvatars.length > 0" class="assignee-avatar-stack" aria-hidden="true">
        <span
          v-for="assignee in visibleAvatars"
          :key="assignee.key"
          class="assignee-avatar"
          :class="{ 'assignee-avatar--photo': Boolean(assignee.avatarUrl) }"
          :style="assignee.avatarUrl ? undefined : avatarStyle(assignee)"
        >
          <img v-if="assignee.avatarUrl" :src="assignee.avatarUrl" alt="" class="assignee-avatar-image" />
          <span v-else>{{ avatarInitial(assignee.name) }}</span>
        </span>
        <span v-if="triggerMode === 'avatar' && hiddenAvatarCount > 0" class="assignee-avatar assignee-avatar--neutral">
          +{{ hiddenAvatarCount }}
        </span>
      </span>
      <span v-else class="assignee-avatar assignee-avatar--placeholder" aria-hidden="true">
        <UserRound class="assignee-trigger-icon" aria-hidden="true" />
      </span>
      <span v-if="triggerMode === 'full'" class="assignee-trigger-label">{{ displayLabel }}</span>
    </button>

    <Teleport to="body">
      <div
        v-if="isOpen"
        ref="popoverRef"
        class="assignee-popover"
        :style="popoverStyle"
        role="dialog"
        :aria-label="t('common.assignee')"
        @keydown.esc.stop.prevent="close({ restoreFocus: true })"
      >
      <label class="assignee-search">
        <Search class="assignee-search-icon" aria-hidden="true" />
        <input
          ref="searchInputRef"
          v-model="query"
          type="search"
          class="assignee-search-input"
          :placeholder="t('assigneeSelect.searchPlaceholder')"
          :aria-label="t('assigneeSelect.searchPlaceholder')"
          autocomplete="off"
          @keydown="onSearchKeydown"
        />
        <button
          v-if="query"
          type="button"
          class="assignee-search-clear no-tight"
          :aria-label="t('assigneeSelect.clearSearch')"
          @click.stop="clearQuery"
        >
          <X :size="12" aria-hidden="true" />
        </button>
      </label>

      <div
        :id="listboxId"
        ref="optionsRef"
        class="assignee-options"
        role="listbox"
        aria-multiselectable="true"
        :aria-label="t('common.assignee')"
      >
        <template v-for="(option, index) in visibleOptions" :key="option.key">
          <button
            type="button"
            class="assignee-option"
            :class="{
              'assignee-option--highlighted': index === highlightedIndex,
              'assignee-option--selected': optionIsSelected(option)
            }"
            role="option"
            :aria-selected="optionIsSelected(option)"
            @mouseenter="highlightedIndex = index"
            @mousedown.prevent
            @click="selectOption(option)"
          >
            <span
              v-if="option.key === ''"
              class="assignee-avatar assignee-avatar--placeholder"
              aria-hidden="true"
            >
              <UserRound :size="12" />
            </span>
            <span
              v-else-if="option.avatarUrl"
              class="assignee-avatar assignee-avatar--photo"
              aria-hidden="true"
            >
              <img :src="option.avatarUrl" alt="" class="assignee-avatar-image" />
            </span>
            <span v-else class="assignee-avatar" :style="avatarStyle(option)" aria-hidden="true">
              <span>{{ avatarInitial(option.name) }}</span>
            </span>
            <span class="assignee-option-label">{{ option.name }}</span>
            <span v-if="option.principalType === 'external'" class="assignee-option-type">{{ t('assigneeSelect.external') }}</span>
            <Check v-if="optionIsSelected(option)" class="assignee-option-check" :stroke-width="2.25" aria-hidden="true" />
          </button>
          <div
            v-if="option.key === '' && showUnassignedDivider"
            class="assignee-divider"
            role="separator"
          />
        </template>
        <p v-if="visibleOptions.length === 0" class="assignee-empty" role="status">
          {{ t('assigneeSelect.noResults') }}
        </p>
      </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.assignee-select {
  position: relative;
  display: inline-flex;
  min-width: 0;
}
.assignee-trigger {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  min-height: 32px;
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: var(--font-size-caption);
  cursor: pointer;
  transition: background var(--transition-fast), border-color var(--transition-fast), color var(--transition-fast);
}
.assignee-trigger:hover,
.assignee-trigger:focus-visible,
.assignee-select--open .assignee-trigger {
  border-color: var(--color-border);
  background: var(--sidebar-item-hover);
  color: var(--color-text-primary);
}
.assignee-trigger:focus-visible {
  outline: 2px solid var(--color-focus-ring);
  outline-offset: 1px;
}
.assignee-trigger:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.assignee-select--default,
.assignee-select--default .assignee-trigger {
  width: 100%;
}
.assignee-select--compact .assignee-trigger {
  min-height: 28px;
  padding: 2px 7px;
  border-color: var(--color-border-subtle);
  border-radius: var(--radius-full);
}
.assignee-select--avatar .assignee-trigger {
  min-width: 28px;
  min-height: 28px;
  height: 28px;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
}
.assignee-select--avatar .assignee-trigger:hover,
.assignee-select--avatar.assignee-select--open .assignee-trigger {
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-accent) 10%, transparent);
}
.assignee-trigger-icon {
  width: 12px;
  height: 12px;
  flex: 0 0 12px;
}
.assignee-trigger-label,
.assignee-option-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.assignee-trigger-label {
  flex: 1;
  text-align: left;
}
.assignee-avatar-stack {
  --assignee-avatar-overlap: 8px;
  display: inline-flex;
  align-items: center;
}
.assignee-avatar-stack .assignee-avatar + .assignee-avatar {
  margin-inline-start: calc(-1 * var(--assignee-avatar-overlap));
}
.assignee-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  flex: 0 0 24px;
  box-sizing: border-box;
  border-radius: var(--radius-full);
  border: 1px solid var(--color-avatar-border);
  box-shadow: var(--shadow-subtle);
  background: var(--color-avatar-bg);
  color: var(--color-avatar-text);
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  line-height: 1;
  letter-spacing: -0.02em;
  overflow: hidden;
}
.assignee-avatar--photo {
  padding: 0;
}
.assignee-avatar--placeholder {
  background: var(--color-bg-base);
  border: 1px dashed var(--color-border-strong);
  box-shadow: none;
  color: var(--color-text-muted);
}
.assignee-avatar-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.assignee-avatar--neutral {
  background: var(--color-bg-muted);
  color: var(--color-text-muted);
}
.assignee-popover {
  position: fixed;
  z-index: 1200;
  width: 252px;
  max-height: min(336px, calc(100vh - 16px));
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-bg-elevated);
  box-shadow: var(--shadow-popover), inset 0 1px 0 var(--color-border-specular);
  animation: assignee-popover-in 150ms cubic-bezier(0.2, 0.9, 0.3, 1);
  transform-origin: top left;
}
@keyframes assignee-popover-in {
  from {
    opacity: 0;
    transform: translateY(-3px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}
@keyframes assignee-check-pop {
  from {
    opacity: 0;
    transform: scale(0.72);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
.assignee-search {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 38px;
  padding: 0 12px;
  border-bottom: 1px solid var(--color-border-subtle);
  background: var(--color-bg-elevated);
  cursor: text;
}
.assignee-search-icon {
  width: 14px;
  height: 14px;
  flex: 0 0 14px;
  color: var(--color-text-muted);
  transition: color var(--transition-fast);
}
.assignee-search:focus-within .assignee-search-icon {
  color: var(--color-text-primary);
}
.assignee-search-input {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 34px;
  padding: 4px 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  font-size: var(--font-size-body);
}
.assignee-search-input::placeholder {
  color: var(--color-text-muted);
}
.assignee-search-input::-webkit-search-cancel-button {
  display: none;
}
.assignee-search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  flex: 0 0 18px;
  border-radius: var(--radius-full);
  color: var(--color-text-muted);
  background: transparent;
  transition: background var(--transition-fast), color var(--transition-fast);
}
.assignee-search-clear:hover {
  background: var(--sidebar-item-hover);
  color: var(--color-text-primary);
}
.assignee-options {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 288px;
  overflow-y: auto;
  padding: 6px;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border-strong) transparent;
}
.assignee-divider {
  height: 1px;
  margin: 4px 8px;
  background: var(--color-border-subtle);
  flex-shrink: 0;
}
.assignee-option {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 34px;
  padding: 5px 8px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  font-size: var(--font-size-body);
  text-align: left;
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast), transform 80ms ease;
}
.assignee-option:active {
  transform: scale(0.99);
}
.assignee-option:hover,
.assignee-option--highlighted {
  background: var(--sidebar-item-hover);
  color: var(--color-text-primary);
}
.assignee-option--selected {
  background: var(--color-bg-active);
  color: var(--color-text-primary);
  font-weight: var(--font-weight-medium);
}
.assignee-option--selected:hover,
.assignee-option--selected.assignee-option--highlighted {
  background: var(--sidebar-item-hover-strong);
}
.assignee-option:focus-visible {
  outline: 2px solid var(--color-focus-ring);
  outline-offset: -2px;
}
.assignee-option-label {
  flex: 1;
}
.assignee-option-type {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: var(--radius-full);
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  color: var(--color-text-muted);
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  line-height: 1.4;
}
.assignee-option-check {
  width: 14px;
  height: 14px;
  flex: 0 0 14px;
  color: var(--color-accent);
  animation: assignee-check-pop 150ms cubic-bezier(0.2, 0.9, 0.3, 1);
}
.assignee-empty {
  margin: 0;
  padding: 20px 12px;
  color: var(--color-text-muted);
  font-size: var(--font-size-caption);
  text-align: center;
}
@media (prefers-reduced-motion: reduce) {
  .assignee-popover,
  .assignee-option-check {
    animation: none;
  }
  .assignee-option:active {
    transform: none;
  }
}
</style>
