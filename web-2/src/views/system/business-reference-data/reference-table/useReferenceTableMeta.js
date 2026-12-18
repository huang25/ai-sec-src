import { businessReferenceDataApi } from '@/api/backend/api/businessReferenceData'
import { checkTag, normalizeTags } from './business-reference-data-state.mjs'
import { applyDetail } from './business-reference-data-utils.js'

/** 元信息编辑（名称/描述/标签）、删除确认 */
export function createMetaActions(ds) {
  return {
    openEdit,
    closeEdit,
    saveEdit,
    loadTagSuggestions,
    pickTag,
    addTag,
    removeTag,
    askDelete,
    cancelDelete,
    confirmDelete,
  }

  function openEdit(id) {
    const target = ds.items.find(item => item.id === id) || (ds.current?.id === id ? ds.current : null)
    if (!target) {
      return
    }
    ds.editId = id
    ds.editForm.name = target.name
    ds.editForm.description = target.description || ''
    ds.editForm.tags = normalizeTags(target.tags)
    ds.editForm.tagDraft = ''
    ds.editForm.error = ''
    ds.loadTagSuggestions('')
  }

  function closeEdit() {
    ds.editId = ''
    ds.editForm.error = ''
    ds.editForm.tagDraft = ''
    ds.tagSuggestions = []
  }

  async function saveEdit() {
    const name = ds.editForm.name.trim()
    if (!name) {
      ds.editForm.error = '基础数据表名称不能为空'
      return false
    }
    const tags = normalizeTags([...ds.editForm.tags, ds.editForm.tagDraft.trim()])
    ds.busy = true
    try {
      const updated = await businessReferenceDataApi.update(ds.editId, {
        name,
        description: ds.editForm.description.trim(),
        tags,
      })
      applyDetail(ds, updated)
      closeEdit()
      await ds.refresh()
      ds.toast('基础数据表名称、描述与标签已更新')
      return true
    }
    catch (error) {
      ds.editForm.error = error?.message || '保存失败'
      return false
    }
    finally {
      ds.busy = false
    }
  }

  async function loadTagSuggestions(keyword) {
    try {
      ds.tagSuggestions = await businessReferenceDataApi.tagSuggestions(keyword)
    }
    catch {
      ds.tagSuggestions = []
    }
  }

  function addTag(text) {
    const input = text ?? ds.editForm.tagDraft
    const result = checkTag(ds.editForm.tags, input)
    if (result.error) {
      ds.toast(result.error)
      return false
    }
    ds.editForm.tags.push(result.tag)
    ds.editForm.tagDraft = ''
    return true
  }

  function pickTag(tag) {
    if (ds.editForm.tags.includes(tag)) {
      ds.editForm.tagDraft = ''
      return false
    }
    return addTag(tag)
  }

  function removeTag(tag) {
    const index = ds.editForm.tags.indexOf(tag)
    if (index < 0) {
      return false
    }
    ds.editForm.tags.splice(index, 1)
    return true
  }

  function askDelete(id) {
    ds.pendingDelete = ds.items.find(item => item.id === id) || null
  }

  function cancelDelete() {
    ds.pendingDelete = null
  }

  async function confirmDelete() {
    const target = ds.pendingDelete
    ds.pendingDelete = null
    if (!target) {
      return false
    }
    try {
      await businessReferenceDataApi.remove(target.id)
      if (ds.currentId === target.id) {
        ds.closeDetail()
      }
      await ds.refresh()
      ds.toast('基础数据表已删除')
      return true
    }
    catch {
      return false
    }
  }

}
