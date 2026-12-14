import { createApp, defineComponent, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { AssigneeOption, Task } from '../types/domain'
import { i18n } from '../i18n'
import IssueComposer from './IssueComposer.vue'
import { useAssigneeStore } from '../store/assigneeStore'
import { useAuthStore } from '../store/authStore'
import { useProjectStore } from '../store/projectStore'
import { useTaskStore } from '../store/taskStore'

vi.mock('../services/api/auth', () => ({
  authApi: {
    startDocumentAssetSession: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined)
  }
}))

vi.mock('./BlockNoteEditorWrapper.vue', () => ({
  default: defineComponent({
    name: 'BlockNoteEditorStub',
    props: { modelValue: { type: String, default: '' } },
    emits: ['upload-state-change'],
    mounted() {
      this.$emit('upload-state-change', { hasPending: false, hasFailed: false })
    },
    template: '<textarea class="description-stub" :value="modelValue" />'
  })
}))

vi.mock('./ui/CustomDatePicker.vue', () => ({
  default: defineComponent({ name: 'CustomDatePickerStub', template: '<button type="button" class="custom-date-stub" />' })
}))

vi.mock('./TaskLabelCombobox.vue', () => ({
  default: defineComponent({
    name: 'TaskLabelComboboxStub',
    props: { labels: { type: Array, default: () => [] } },
    emits: ['pick'],
    template: `<button type="button" class="label-stub" @click="$emit('pick', { id: 42, name: '旧标签' })">{{ labels.length }}</button>`
  })
}))

const SELF_ID = 7
const assignees: AssigneeOption[] = [
  { key: 'user:8', name: '李明', principalType: 'human' },
  { key: `user:${SELF_ID}`, name: '黄志文', principalType: 'human' }
]

function tokenFor(id: number) {
  return `header.${btoa(JSON.stringify({ sub: String(id) }))}.signature`
}

let app: ReturnType<typeof createApp> | null = null

async function mountComposer(activeId = 1, {
  projectId = 1, global = false, parentNumericId = null as number | null, userId = SELF_ID, archived = false
} = {}) {
  app?.unmount()
  localStorage.clear()
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().setSession(tokenFor(userId), userId, '黄志文')
  const base = { creatorId: userId, pinned: false, createdAt: '', archivedAt: null }
  useProjectStore().projects = [
    { ...base, id: 1, name: '个人空间', identifier: 'P', kind: 'PERSONAL' },
    { ...base, id: 2, name: 'EasyGo', identifier: 'EG', kind: 'STANDARD', archivedAt: archived ? '2026-12-14' : null },
    { ...base, id: 3, name: '运营', identifier: 'OP', kind: 'STANDARD' }
  ]
  useProjectStore().setActiveProject(activeId)
  useAssigneeStore().optionsByProject = { 1: assignees, 2: [assignees[0]!], 3: [] }
  const created: Parameters<ReturnType<typeof useTaskStore>['createTask']>[0][] = []
  const taskStore = useTaskStore()
  vi.spyOn(taskStore, 'createTask').mockImplementation(async (data) => {
    created.push(data)
    return { id: 'LL-1', numericId: 1, projectId: data.projectId } as Task
  })

  const host = document.createElement('div')
  document.body.appendChild(host)
  app = createApp(IssueComposer, { open: true, projectId, global, parentNumericId })
  app.use(pinia)
  app.use(i18n)
  app.mount(host)
  await nextTick()
  return { created }
}

function triggerLabel(): string | null {
  return document.body.querySelector('.composer-property--assignee .assignee-trigger-label')?.textContent ?? null
}

async function submit(title: string) {
  const titleInput = document.body.querySelector<HTMLInputElement>('.composer-title-input')!
  titleInput.value = title
  titleInput.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  document.body.querySelector<HTMLButtonElement>('.composer-submit')!.click()
  await nextTick()
  await nextTick()
}

beforeEach(() => {
  sessionStorage.clear()
  document.body.innerHTML = ''
})

afterEach(() => {
  app?.unmount()
  app = null
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

function destination() {
  return document.querySelector('.composer-title')?.textContent
}

async function chooseDestination(id: number) {
  const button = document.querySelector<HTMLButtonElement>('.composer-destination button')!
  button.click()
  await nextTick()
  document.getElementById(button.getAttribute('aria-controls') + '-opt-' + id)!.click()
  await nextTick()
}

describe('新建任务归属', () => {
  it('切换后保留标题、清除原空间的标签和负责人，继续创建和重开沿用成功归属', async () => {
    const { created } = await mountComposer()
    expect(destination()).toContain('个人 · 仅自己')
    const input = document.querySelector<HTMLInputElement>('.composer-title-input')!
    input.value = '任务一'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    document.querySelector<HTMLButtonElement>('.label-stub')!.click()
    await nextTick()
    expect(document.querySelector('.label-stub')?.textContent).toBe('1')
    await chooseDestination(2)
    expect(input.value).toBe('任务一')
    expect(triggerLabel()).toBe('未分配')
    expect(destination()).toContain('EasyGo · 项目成员可见')
    expect(useProjectStore().activeProjectId).toBe(1)
    document.querySelector<HTMLInputElement>('.composer-more input')!.click()
    await submit(input.value)
    expect(input.value).toBe('')
    expect(destination()).toContain('EasyGo')
    await submit('任务二')
    expect(created.map(data => data.projectId)).toEqual([2, 2])
    expect(created[0]).toMatchObject({ title: '任务一', labels: [], assigneeKeys: [] })
    await mountComposer()
    expect(destination()).toContain('EasyGo')
    await chooseDestination(1)
    await submit('个人记录')
    await mountComposer()
    expect(destination()).toContain('个人 · 仅自己')
  })

  it('全局、个人、各项目和各账号隔离，子任务继承父任务且不更新缓存', async () => {
    await mountComposer()
    await chooseDestination(2)
    await submit('记入项目')
    await mountComposer(1, { global: true })
    expect(destination()).toContain('个人 · 仅自己')
    await mountComposer(3, { projectId: 3 })
    expect(destination()).toContain('运营')
    await mountComposer(1, { userId: 8 })
    expect(destination()).toContain('个人 · 仅自己')
    const { created } = await mountComposer(1, { parentNumericId: 21 })
    expect(document.querySelector('.composer-destination')).toBeNull()
    expect(destination()).toContain('个人 · 仅自己')
    await submit('子任务')
    expect(created[0]).toMatchObject({ projectId: 1, parentId: 21 })
    await mountComposer()
    expect(destination()).toContain('EasyGo')
  })

  it('取消或失败保留上一次成功归属，归档后清理过期选择', async () => {
    await mountComposer()
    await chooseDestination(2)
    await submit('成功')
    await chooseDestination(3)
    document.querySelector<HTMLButtonElement>('.composer-close')!.click()
    await mountComposer()
    expect(destination()).toContain('EasyGo')
    await chooseDestination(3)
    vi.mocked(useTaskStore().createTask).mockRejectedValueOnce(new Error('创建失败'))
    await submit('失败')
    await mountComposer()
    expect(destination()).toContain('EasyGo')
    await mountComposer(1, { archived: true })
    expect(destination()).toContain('个人 · 仅自己')
    await mountComposer()
    expect(destination()).toContain('个人 · 仅自己')
  })

  it('浏览器禁用缓存时，继续创建保留本次选择', async () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => { throw new DOMException('Storage disabled') },
      setItem: () => { throw new DOMException('Storage disabled') }
    })
    const { created } = await mountComposer()
    await chooseDestination(2)
    document.querySelector<HTMLInputElement>('.composer-more input')!.click()
    await submit('第一条')
    expect(document.querySelector('[role="alert"]')).toBeNull()
    await submit('第二条')
    expect(created.map(data => data.projectId)).toEqual([2, 2])
  })

  it('编辑中失去项目访问权时保留草稿并要求选择新归属', async () => {
    const { created } = await mountComposer()
    await chooseDestination(2)
    useProjectStore().projects = useProjectStore().projects.filter(p => p.id !== 2)
    await submit('草稿')
    expect(created).toHaveLength(0)
    expect(destination()).toContain('选择目标空间')
    await chooseDestination(1)
    document.querySelector<HTMLButtonElement>('.composer-submit')!.click()
    await nextTick()
    expect(created[0]).toMatchObject({ title: '草稿', projectId: 1 })
  })
})

describe('新建任务面板的默认负责人', () => {
  it('打开面板时负责人已选中当前操作用户，并随任务一起提交', async () => {
    const { created } = await mountComposer(37)

    expect(triggerLabel()).toBe('黄志文')

    await submit('写周报')

    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ projectId: 1, title: '写周报', assigneeKeys: [`user:${SELF_ID}`] })
  })

  it('手动改成未分配后按未分配提交', async () => {
    const { created } = await mountComposer()

    document.body.querySelector<HTMLButtonElement>('.composer-property--assignee .assignee-trigger')!.click()
    await nextTick()
    const unassignedOption = document.querySelectorAll<HTMLButtonElement>('.assignee-popover .assignee-option')[0]!
    unassignedOption.click()
    await nextTick()
    expect(triggerLabel()).toBe('未分配')

    await submit('写周报')

    expect(created[0]).toMatchObject({ assigneeKeys: [] })
  })

  it('adds a second person alongside the default assignee', async () => {
    const { created } = await mountComposer()

    document.querySelector<HTMLButtonElement>('.composer-property--assignee .assignee-trigger')!.click()
    await nextTick()
    document.querySelectorAll<HTMLButtonElement>('.assignee-popover .assignee-option')[1]!.click()
    await nextTick()

    expect(triggerLabel()).toBe('黄志文, 李明')
    await submit('共同负责的任务')
    expect(created[0]).toMatchObject({ assigneeKeys: [`user:${SELF_ID}`, 'user:8'] })
  })

  it('创建失败时保留标题并展示错误，重试时提交原有输入', async () => {
    const { created } = await mountComposer()
    const createTask = vi.mocked(useTaskStore().createTask)
    createTask.mockRejectedValueOnce(new Error('网络不可用'))

    await submit('待重试任务')

    expect(document.body.querySelector('[role="alert"]')?.textContent).toBe('网络不可用')
    expect(document.body.querySelector<HTMLInputElement>('.composer-title-input')?.value).toBe('待重试任务')

    document.body.querySelector<HTMLButtonElement>('.composer-submit')!.click()
    await nextTick()
    await nextTick()

    expect(document.body.querySelector('[role="alert"]')).toBeNull()
    expect(created[0]).toMatchObject({ title: '待重试任务' })
  })
})
