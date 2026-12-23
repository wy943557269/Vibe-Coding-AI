<script setup lang="ts">
import { ref } from 'vue'
import { useNovelStore } from '../stores/novels'
import type { Novel } from '../types'
import { formatTags, parseTags } from '../utils/tags'
import BaseModal from './BaseModal.vue'
import TagEditor from './TagEditor.vue'

const props = defineProps<{
  novel: Pick<Novel, 'id' | 'title' | 'genre'>
}>()

const emit = defineEmits<{
  close: []
  updated: [genre: string]
}>()

const store = useNovelStore()

const draftTags = ref<string[]>(parseTags(props.novel.genre))
const editorRef = ref<InstanceType<typeof TagEditor> | null>(null)
const saving = ref(false)
const saveError = ref('')

function handleClose() {
  if (saving.value) return
  emit('close')
}

async function submit() {
  if (saving.value) return
  if (editorRef.value && !editorRef.value.commitPending()) return
  const nextGenre = formatTags(draftTags.value)
  const currentGenre = formatTags(parseTags(props.novel.genre))
  if (nextGenre === currentGenre) {
    emit('close')
    return
  }
  saving.value = true
  saveError.value = ''
  try {
    const updated = await store.updateNovelTags(props.novel.id, draftTags.value)
    emit('updated', updated?.genre ?? nextGenre)
    emit('close')
  } catch (error) {
    saveError.value = error instanceof Error ? error.message : '保存标签失败，请稍后重试'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <BaseModal :title="`编辑标签 · 《${novel.title}》`" @close="handleClose">
    <form id="edit-tags-form" class="tags-form" @submit.prevent="submit">
      <div class="field">
        <span class="field-label">作品类型 / 标签</span>
        <TagEditor ref="editorRef" v-model="draftTags" :disabled="saving" />
      </div>
      <p v-if="saveError" class="tags-error">{{ saveError }}</p>
    </form>

    <template #footer>
      <button class="btn" type="button" :disabled="saving" @click="handleClose">取消</button>
      <button class="btn btn-primary" type="submit" form="edit-tags-form" :disabled="saving">
        {{ saving ? '保存中…' : '保存标签' }}
      </button>
    </template>
  </BaseModal>
</template>

<style scoped>
.tags-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tags-error {
  color: var(--danger);
  font-size: 12px;
}
</style>
