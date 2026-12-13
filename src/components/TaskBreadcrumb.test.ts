import { describe, expect, it } from 'vitest'
import taskEditorSource from './TaskEditor.vue?raw'

describe('task editor breadcrumb navigation', () => {
  it('supports project and parent task navigation in breadcrumb', () => {
    expect(taskEditorSource).toContain('@click="navigateToProject"')
    expect(taskEditorSource).toContain('v-if="parentTaskKey"')
    expect(taskEditorSource).toContain('@click="navigateToParentTask"')
    expect(taskEditorSource).toContain('projectStore.spacePath(props.task.projectId)')
    expect(taskEditorSource).toContain('const parentTaskKey = computed(() => props.task?.parentTaskKey)')
    expect(taskEditorSource).toContain('navigateTo(parentTaskKey.value)')
    expect(taskEditorSource).toContain('displayTaskKey(parentTaskKey.value, personal.value)')
    expect(taskEditorSource).toContain('{{ parentBreadcrumbLabel }}')
    expect(taskEditorSource).toContain('<span v-if="task" class="editor-breadcrumb-current">{{ displayTaskKey(task.id, personal) }}</span>')
    expect(taskEditorSource).not.toContain('class="editor-parent-link"')
  })
})
