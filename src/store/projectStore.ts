import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { projectApi } from '../services/api/project'
import type { Project } from '../types/domain'

export const useProjectStore = defineStore('projectStore', () => {
  const projects = ref<Project[]>([])
  const personalProject = computed(() => projects.value.find(p => p.kind === 'PERSONAL'))
  const activeProjects = computed(() => projects.value.filter(p => p.archivedAt == null))
  const standardProjects = computed(() => activeProjects.value.filter(p => p.kind === 'STANDARD'))
  const pinnedProjects = computed(() => standardProjects.value.filter(p => p.pinned))
  const archivedProjects = computed(() => projects.value.filter(p => p.kind === 'STANDARD' && p.archivedAt != null))
  const loadFailed = ref(false)
  let listRevision = 0
  let session = 0

  function isArchived(id: number | null | undefined) {
    return projects.value.some(p => p.id === id && p.archivedAt != null)
  }
  const activeProjectId = ref<number | null>(null)
  const loaded = ref(false)

  function spacePath(id: number) {
    return id === personalProject.value?.id ? '/personal' : '/projects/' + id
  }

  function resetSession() {
    session++
    listRevision++
    loaded.value = false
    loadFailed.value = false
    activeProjectId.value = null
    projects.value = []
  }

  async function fetchProjects() {
    const revision = ++listRevision
    try {
      const list = await projectApi.list()
      if (revision !== listRevision) return projects.value
      projects.value = list
      loadFailed.value = false
      if (!list.some(p => p.id === activeProjectId.value)) activeProjectId.value = null
      return list
    } catch (error) {
      if (revision === listRevision) loadFailed.value = true
      throw error
    } finally {
      if (revision === listRevision) loaded.value = true
    }
  }

  // 写入已提交时只重试列表读取。刷新失败不能诱导用户重复创建或再次归档。
  async function refreshAfterWrite(owner: number, archivedId?: number) {
    if (owner !== session) return
    const request = fetchProjects()
    const revision = listRevision
    try {
      await request
    } catch {
      if (revision !== listRevision || archivedId == null) return
      // 归档时间以服务端为准。读回前先从可写目标和侧栏隐藏此项目。
      projects.value = projects.value.filter(p => p.id !== archivedId)
      if (activeProjectId.value === archivedId) activeProjectId.value = null
    }
  }

  async function setPinned(id: number, pinned: boolean) {
    const project = standardProjects.value.find(p => p.id === id)
    if (!project || project.pinned === pinned) return
    const owner = session
    await projectApi.setPinned(id, pinned)
    if (owner === session) project.pinned = pinned
    await refreshAfterWrite(owner)
  }

  async function setArchived(id: number, archived: boolean) {
    const project = projects.value.find(p => p.id === id && p.kind === 'STANDARD')
    if (!project || (project.archivedAt != null) === archived) return
    const owner = session
    await projectApi.setArchived(id, archived)
    await refreshAfterWrite(owner, archived ? id : undefined)
  }

  function setActiveProject(id: number | null) {
    activeProjectId.value = id
  }

  async function createProject(body: { name: string; identifier: string }) {
    const owner = session
    const project = await projectApi.create(body)
    await refreshAfterWrite(owner)
    return project
  }

  async function reorderProjects(projectIds: number[]) {
    const currentProjects = pinnedProjects.value
    const currentIds = currentProjects.map((project) => project.id)
    const requestedIds = new Set(projectIds)
    if (
      requestedIds.size !== projectIds.length ||
      requestedIds.size !== currentIds.length ||
      currentIds.some((id) => !requestedIds.has(id))
    ) {
      throw new Error('项目顺序与当前项目列表不一致')
    }

    const previousProjects = projects.value
    const ordered = projectIds.map(id => currentProjects.find(project => project.id === id)!)
    // 排序只替换可拖拽的槽位，未置顶、已归档和个人空间仍保留在项目目录中。
    let slot = 0
    const revision = ++listRevision
    projects.value = previousProjects.map(p => requestedIds.has(p.id) ? ordered[slot++]! : p)
    try {
      await projectApi.reorder(projectIds)
    } catch (error) {
      if (revision === listRevision) projects.value = previousProjects
      throw error
    }
  }

  async function updateProject(
    id: number,
    body: { name?: string; identifier?: string }
  ) {
    const owner = session
    const project = await projectApi.update(id, body)
    const idx = projects.value.findIndex(p => p.id === id)
    if (owner === session && idx >= 0) projects.value[idx] = project
    return project
  }

  async function deleteProject(id: number) {
    const owner = session
    await projectApi.delete(id)
    if (owner !== session) return
    listRevision++
    projects.value = projects.value.filter((project) => project.id !== id)
    if (activeProjectId.value === id) {
      activeProjectId.value = null
    }
  }

  async function inviteToProject(id: number, email: string) {
    await projectApi.invite(id, { email })
  }

  return {
    projects,
    standardProjects,
    activeProjects,
    pinnedProjects,
    archivedProjects,
    isArchived,
    resetSession,
    loadFailed,
    setPinned,
    setArchived,
    personalProject,
    spacePath,
    loaded,
    activeProjectId,
    fetchProjects,
    setActiveProject,
    createProject,
    reorderProjects,
    updateProject,
    deleteProject,
    inviteToProject
  }
})
