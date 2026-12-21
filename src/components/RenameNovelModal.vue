<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { useNovelStore } from '../stores/novels'
import type { Novel } from '../types'
import BaseModal from './BaseModal.vue'

const props = defineProps<{
  novel: Pick<Novel, 'id' | 'title'>
}>()

const emit = defineEmits<{
  close: []
  renamed: [title: string]
}>()

const store = useNovelStore()

const titleInput = ref(props.novel.title)
const inputRef = ref<HTMLInputElement | null>(null)
const saving = ref(false)
const saveError = ref('')

const trimmedTitle = computed(() => titleInput.value.trim())

onMounted(async () => {
  await nextTick()
  inputRef.value?.focus()
  inputRef.value?.select()
})

function handleClose() {
  if (saving.value) return
  emit('close')
}

async function submit() {
  if (saving.value) return
  if (!trimmedTitle.value) {
    saveError.value = '作品名称不能为空'
    inputRef.value?.focus()
    return
  }
  if (trimmedTitle.value === props.novel.title) {
    emit('close')
    return
  }
  saving.value = true
  saveError.value = ''
  try {
    const updated = await store.renameNovel(props.novel.id, trimmedTitle.value)
    emit('renamed', updated?.title ?? trimmedTitle.value)
    emit('close')
  } catch (error) {
    saveError.value = error instanceof Error ? error.message : '重命名失败，请稍后重试'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <BaseModal title="重命名作品" @close="handleClose">
    <form id="rename-novel-form" class="rename-form" @submit.prevent="submit">
      <label class="field">
        <span class="field-label">新书名</span>
        <input
          ref="inputRef"
          v-model="titleInput"
          class="input"
          type="text"
          placeholder="请输入新的作品名称"
          :disabled="saving"
          @input="saveError = ''"
        />
      </label>
      <p v-if="saveError" class="rename-error">{{ saveError }}</p>
    </form>

    <template #footer>
      <button class="btn" type="button" :disabled="saving" @click="handleClose">取消</button>
      <button
        class="btn btn-primary"
        type="submit"
        form="rename-novel-form"
        :disabled="!trimmedTitle || saving"
      >
        {{ saving ? '保存中…' : '保存' }}
      </button>
    </template>
  </BaseModal>
</template>

<style scoped>
.rename-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rename-error {
  color: var(--danger);
  font-size: 12px;
}
</style>
