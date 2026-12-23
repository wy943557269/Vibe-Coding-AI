<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { normalizeTags, parseTags } from '../utils/tags'

const props = defineProps<{
  modelValue: string[]
  disabled?: boolean
  placeholder?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [tags: string[]]
}>()

const newTagInput = ref('')
const editingIndex = ref<number | null>(null)
const editingValue = ref('')
const editInputRef = ref<HTMLInputElement | HTMLInputElement[] | null>(null)
const errorMessage = ref('')

function focusEditInput() {
  const raw = editInputRef.value
  const input = Array.isArray(raw) ? raw[0] : raw
  input?.focus()
  input?.select()
}

function addFromInput(): boolean {
  const raw = newTagInput.value.trim()
  if (!raw) {
    newTagInput.value = ''
    return true
  }
  const incoming = parseTags(raw)
  if (!incoming.length) {
    errorMessage.value = '请输入有效的标签名称'
    return false
  }
  const existingSet = new Set(props.modelValue)
  const additions = incoming.filter((tag) => !existingSet.has(tag))
  if (!additions.length) {
    errorMessage.value = incoming.length === 1 ? `标签「${incoming[0]}」已存在` : '输入的标签均已存在'
    return false
  }
  errorMessage.value = ''
  emit('update:modelValue', normalizeTags([...props.modelValue, ...additions]))
  newTagInput.value = ''
  return true
}

function onNewTagKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.isComposing) return
  event.preventDefault()
  addFromInput()
}

async function startEdit(index: number) {
  if (props.disabled) return
  const current = props.modelValue[index]
  if (current === undefined) return
  errorMessage.value = ''
  editingIndex.value = index
  editingValue.value = current
  await nextTick()
  focusEditInput()
}

function cancelEdit() {
  editingIndex.value = null
  editingValue.value = ''
  errorMessage.value = ''
}

function commitEdit(): boolean {
  const index = editingIndex.value
  if (index === null) return true
  const raw = editingValue.value.trim()
  if (!raw) {
    editingIndex.value = null
    editingValue.value = ''
    errorMessage.value = ''
    return true
  }
  const parsed = parseTags(raw)
  if (!parsed.length) {
    errorMessage.value = '标签名称不能为空'
    return false
  }
  const others = props.modelValue.filter((_, idx) => idx !== index)
  const otherSet = new Set(others)
  const duplicate = parsed.find((tag) => otherSet.has(tag))
  if (duplicate && parsed.length === 1) {
    errorMessage.value = `标签「${duplicate}」已存在`
    return false
  }
  const next = [...props.modelValue]
  const uniqueParsed = parsed.filter((tag) => !otherSet.has(tag))
  next.splice(index, 1, ...uniqueParsed)
  editingIndex.value = null
  editingValue.value = ''
  errorMessage.value = ''
  emit('update:modelValue', normalizeTags(next))
  return true
}

function onEditKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Enter') {
    event.preventDefault()
    commitEdit()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    cancelEdit()
  }
}

function removeTag(index: number) {
  if (props.disabled) return
  if (editingIndex.value === index) {
    cancelEdit()
  } else if (editingIndex.value !== null && editingIndex.value > index) {
    editingIndex.value -= 1
  }
  errorMessage.value = ''
  emit(
    'update:modelValue',
    props.modelValue.filter((_, idx) => idx !== index),
  )
}

/** 表单提交前自动提交正在编辑的标签或输入框中未按回车的标签 */
function commitPending(): boolean {
  if (editingIndex.value !== null && !commitEdit()) {
    return false
  }
  if (newTagInput.value.trim() && !addFromInput()) {
    return false
  }
  return true
}

defineExpose({ commitPending })
</script>

<template>
  <div class="tag-editor">
    <div v-if="modelValue.length" class="tag-list">
      <div v-for="(tag, index) in modelValue" :key="`${tag}-${index}`" class="tag-item">
        <input
          v-if="editingIndex === index"
          ref="editInputRef"
          v-model="editingValue"
          class="tag-edit-input"
          type="text"
          :disabled="disabled"
          aria-label="修改标签"
          @keydown="onEditKeydown"
          @blur="commitEdit"
        />
        <template v-else>
          <button
            class="tag-label"
            type="button"
            :disabled="disabled"
            title="点击修改标签"
            @click="startEdit(index)"
          >
            {{ tag }}
          </button>
          <button
            class="tag-remove"
            type="button"
            :disabled="disabled"
            :aria-label="`删除标签 ${tag}`"
            title="删除标签"
            @click="removeTag(index)"
          >
            ×
          </button>
        </template>
      </div>
    </div>

    <div class="tag-add-row">
      <input
        v-model="newTagInput"
        class="input tag-input"
        type="text"
        :disabled="disabled"
        :placeholder="placeholder ?? '输入标签后回车添加，如：悬疑、都市奇幻'"
        @keydown="onNewTagKeydown"
        @input="errorMessage = ''"
      />
      <button
        class="btn btn-sm"
        type="button"
        :disabled="disabled || !newTagInput.trim()"
        @click="addFromInput"
      >
        添加
      </button>
    </div>

    <p v-if="errorMessage" class="tag-error">{{ errorMessage }}</p>
    <p v-else class="tag-hint">点击已有标签可修改，支持用逗号、顿号或「·」一次添加多个。</p>
  </div>
</template>

<style scoped>
.tag-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tag-item {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent-strong);
  font-size: 12px;
  line-height: 1.5;
  overflow: hidden;
}

.tag-item:hover {
  border-color: var(--accent);
}

.tag-label {
  padding: 2px 6px 2px 10px;
  border: none;
  background: transparent;
  color: inherit;
  font-size: 12px;
  cursor: pointer;
  word-break: break-all;
}

.tag-label:disabled {
  cursor: not-allowed;
}

.tag-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px 8px 2px 2px;
  border: none;
  background: transparent;
  color: inherit;
  font-size: 13px;
  line-height: 1;
  opacity: 0.7;
  cursor: pointer;
}

.tag-remove:hover:not(:disabled) {
  opacity: 1;
  color: var(--danger);
}

.tag-edit-input {
  width: 120px;
  min-width: 72px;
  max-width: 220px;
  padding: 2px 10px;
  border: 1px solid var(--accent);
  border-radius: 999px;
  background: var(--bg-elev);
  color: var(--text);
  font-size: 12px;
  outline: none;
}

.tag-add-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.tag-input {
  flex: 1;
  min-width: 0;
  padding: 7px 10px;
  font-size: 13px;
}

.btn-sm {
  padding: 7px 12px;
  font-size: 12px;
}

.tag-error {
  color: var(--danger);
  font-size: 12px;
}

.tag-hint {
  color: var(--text-muted);
  font-size: 11px;
}
</style>
