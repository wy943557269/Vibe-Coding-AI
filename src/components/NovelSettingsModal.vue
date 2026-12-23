<script setup lang="ts">
import { ref } from 'vue'
import { useNovelStore } from '../stores/novels'
import type { Novel } from '../types'
import { formatTags, parseTags } from '../utils/tags'
import BaseModal from './BaseModal.vue'
import TagEditor from './TagEditor.vue'

const props = defineProps<{
  novel: Novel
}>()

const emit = defineEmits<{
  close: []
}>()

const store = useNovelStore()
const tagEditorRef = ref<InstanceType<typeof TagEditor> | null>(null)

const draft = ref({
  title: props.novel.title,
  tags: parseTags(props.novel.genre),
  premise: props.novel.premise,
  worldview: props.novel.worldview,
  characters: props.novel.characters.map((character) => ({ ...character })),
})

function addCharacter() {
  draft.value.characters.push({ id: crypto.randomUUID(), name: '', role: '', description: '' })
}

function removeCharacter(id: string) {
  draft.value.characters = draft.value.characters.filter((character) => character.id !== id)
}

const saving = ref(false)
const saveError = ref('')

async function save() {
  const title = draft.value.title.trim()
  if (!title || saving.value) return
  if (tagEditorRef.value && !tagEditorRef.value.commitPending()) return
  saving.value = true
  saveError.value = ''
  try {
    await store.updateNovelMeta(props.novel.id, {
      title,
      genre: formatTags(draft.value.tags),
      premise: draft.value.premise.trim(),
      worldview: draft.value.worldview.trim(),
      characters: draft.value.characters
        .map((character) => ({
          ...character,
          name: character.name.trim(),
          role: character.role.trim(),
          description: character.description.trim(),
        }))
        .filter((character) => character.name),
    })
    emit('close')
  } catch (error) {
    saveError.value = error instanceof Error ? error.message : '保存失败，请稍后重试'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <BaseModal title="作品设定" wide @close="emit('close')">
    <label class="field">
      <span class="field-label">作品名称</span>
      <input v-model="draft.title" class="input" type="text" placeholder="作品名称" />
    </label>

    <div class="field">
      <span class="field-label">类型 / 标签</span>
      <TagEditor ref="tagEditorRef" v-model="draft.tags" :disabled="saving" />
    </div>

    <label class="field">
      <span class="field-label">故事简介</span>
      <textarea
        v-model="draft.premise"
        class="textarea"
        rows="2"
        placeholder="用几句话概括主线冲突和故事基调，AI 续写时会参考这里。"
      />
    </label>

    <label class="field">
      <span class="field-label">世界观设定</span>
      <textarea
        v-model="draft.worldview"
        class="textarea"
        rows="3"
        placeholder="时代背景、地理、规则体系（如魔法 / 科技体系）、阵营等，AI 写作时保持一致。"
      />
    </label>

    <div class="characters-head">
      <span class="field-label">主要角色</span>
      <button class="btn btn-ghost btn-sm" type="button" @click="addCharacter">+ 添加角色</button>
    </div>

    <p v-if="!draft.characters.length" class="characters-empty">
      还没有角色。补充角色设定后，AI 续写会更贴近人物性格。
    </p>

    <div v-for="character in draft.characters" :key="character.id" class="character-row">
      <div class="character-row-fields">
        <input v-model="character.name" class="input" type="text" placeholder="姓名" />
        <input v-model="character.role" class="input" type="text" placeholder="定位（如：主角）" />
        <button class="icon-btn" type="button" title="删除角色" @click="removeCharacter(character.id)">✕</button>
      </div>
      <textarea v-model="character.description" class="textarea" rows="2" placeholder="性格、外貌、动机等设定" />
    </div>

    <p v-if="saveError" class="save-error">{{ saveError }}</p>

    <template #footer>
      <button class="btn" type="button" :disabled="saving" @click="emit('close')">取消</button>
      <button class="btn btn-primary" type="button" :disabled="!draft.title.trim() || saving" @click="save">
        {{ saving ? '保存中…' : '保存设定' }}
      </button>
    </template>
  </BaseModal>
</template>

<style scoped>
.characters-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.btn-sm {
  padding: 5px 10px;
  font-size: 12px;
}

.characters-empty {
  padding: 14px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  font-size: 12px;
  text-align: center;
}

.character-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
}

.character-row-fields {
  display: flex;
  align-items: center;
  gap: 8px;
}

.character-row-fields .input {
  flex: 1;
  min-width: 0;
}

.save-error {
  color: var(--danger);
  font-size: 12px;
}
</style>
