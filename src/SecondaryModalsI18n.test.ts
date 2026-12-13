import { beforeEach, describe, expect, it } from 'vitest'
import { i18n } from './i18n'
import createProjectModalSource from './components/CreateProjectModal.vue?raw'
import projectSettingsModalSource from './components/ProjectSettingsModal.vue?raw'
import projectSettingsDialogSource from './components/ProjectSettingsDialog.vue?raw'
import taskImportModalSource from './components/TaskImportModal.vue?raw'
import issueComposerSource from './components/IssueComposer.vue?raw'
import attachmentListSource from './components/documents/DocumentAttachmentUploadList.vue?raw'
import documentEditorSource from './components/documents/DocumentEditor.vue?raw'

describe('secondary modals use i18n helpers', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('routes project modals through translators', () => {
    expect(createProjectModalSource).toContain("const { t } = useI18n()")
    expect(createProjectModalSource).toContain(":heading=\"t('projectModal.title')\"")
    expect(createProjectModalSource).toContain(":placeholder=\"t('projectModal.form.namePlaceholder')\"")
    expect(projectSettingsModalSource).toContain("const { t } = useI18n()")
    expect(projectSettingsModalSource).toContain('<ProjectSettingsDialog')
    expect(projectSettingsDialogSource).toContain("{{ t('projectSettingsModal.title') }}")
    expect(projectSettingsDialogSource).toContain("{{ t('projectSettingsModal.inviteTitle') }}")
  })

  it('routes the task import modal through translation keys', () => {
    expect(taskImportModalSource).toContain(":aria-label=\"t('taskImportModal.ariaLabel')\"")
    expect(taskImportModalSource).toContain("{{ t('taskImportModal.title') }}")
    expect(taskImportModalSource).toContain("{{ t('taskImportModal.dropzone.title') }}")
    expect(taskImportModalSource).toContain("{{ t('taskImportModal.dropzone.copy') }}")
    expect(taskImportModalSource).toContain("{{ t('taskImportModal.mapping.unmapped') }}")
    expect(taskImportModalSource).toContain("t('taskImportModal.footer.importIssues')")
  })

  it('localizes progress and actions in the current upload controls', () => {
    expect(issueComposerSource).toContain("t('attachments.uploading')")
    expect(issueComposerSource).toContain("t('attachments.uploadFailed')")
    expect(attachmentListSource).toContain("t('documents.uploadProgress')")
    expect(attachmentListSource).toContain("t('documents.uploadRetry')")
    expect(attachmentListSource).toContain("t('documents.uploadCancel')")
  })

  it('passes localized placeholders and file failures into the BlockNote editor', () => {
    expect(issueComposerSource).toContain("t('issueComposer.descriptionPlaceholder')")
    expect(documentEditorSource).toContain("t('documents.bodyPlaceholder')")
    expect(documentEditorSource).toContain("$t('documents.attachmentUploadFailed')")
  })
})

describe('secondary modal translations exist in catalogs', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('exposes the new keys in both locales', () => {
    expect(i18n.global.t('projectModal.title')).toBe('New project')
    expect(
      i18n.global.t('projectSettingsModal.deleteConfirm', { name: 'Foo' })
    ).toBe('Delete project \"Foo\" and all its tasks? This cannot be undone.')
    expect(i18n.global.t('projectSettingsModal.invitePlaceholder')).toBe('name@example.com')
    expect(i18n.global.t('taskImportModal.dropzone.copy')).toBe(
      'Required template columns: title, importId. Optional: parentImportId, description, status, priority, assignee, plannedStartDate, dueDate, progressPercent.'
    )
    expect(i18n.global.t('taskImportModal.footer.importIssues')).toBe('Import issues')
    expect(i18n.global.t('attachments.uploading')).toBe('Uploading...')
    expect(i18n.global.t('taskImage.altFallback')).toBe('image')
    expect(i18n.global.t('editor.placeholder')).toBe('Write something...')
    expect(i18n.global.t('taskImportModal.fields.importId')).toBe('Import ID')

    i18n.global.locale.value = 'zh-CN'

    expect(i18n.global.t('projectModal.title')).toBe('新建项目')
    expect(
      i18n.global.t('projectSettingsModal.deleteConfirm', { name: 'Foo' })
    ).toBe('删除项目“Foo”及其所有任务？该操作无法撤销。')
    expect(i18n.global.t('projectSettingsModal.invitePlaceholder')).toBe('name@example.com')
    expect(i18n.global.t('taskImportModal.dropzone.copy')).toBe(
      '必填模板列：title、importId。可选：parentImportId、description、status、priority、assignee、plannedStartDate、dueDate、progressPercent。'
    )
    expect(i18n.global.t('taskImportModal.footer.importIssues')).toBe('导入任务')
    expect(i18n.global.t('attachments.uploading')).toBe('上传中...')
    expect(i18n.global.t('taskImage.altFallback')).toBe('图片')
    expect(i18n.global.t('editor.placeholder')).toBe('输入内容…')
    expect(i18n.global.t('taskImportModal.fields.importId')).toBe('导入 ID')
  })
})
