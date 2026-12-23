<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import BaseModal from '../components/BaseModal.vue'
import EditTagsModal from '../components/EditTagsModal.vue'
import RenameNovelModal from '../components/RenameNovelModal.vue'
import TagEditor from '../components/TagEditor.vue'
import { useNovelStore } from '../stores/novels'
import type { Novel } from '../types'
import { countNovelWords, formatDate } from '../utils/format'
import { formatTags, parseTags } from '../utils/tags'

const router = useRouter()
const store = useNovelStore()

const showCreate = ref(false)
const creating = ref(false)
const createError = ref('')
const deletingId = ref<string | null>(null)
const renamingNovel = ref<Novel | null>(null)
const taggingNovel = ref<Novel | null>(null)
const createTagEditorRef = ref<InstanceType<typeof TagEditor> | null>(null)
const form = ref<{ title: string; tags: string[]; premise: string }>({ title: '', tags: [], premise: '' })

const sortedNovels = computed(() => [...store.novels].sort((a, b) => b.updatedAt - a.updatedAt))

onMounted(() => {
  void store.ensureLoaded()
})

function openCreate() {
  form.value = { title: '', tags: [], premise: '' }
  createError.value = ''
  showCreate.value = true
}

async function submitCreate() {
  const title = form.value.title.trim()
  if (!title || creating.value) return
  if (createTagEditorRef.value && !createTagEditorRef.value.commitPending()) return
  creating.value = true
  createError.value = ''
  try {
    const novel = await store.createNovel({
      title,
      genre: formatTags(form.value.tags),
      premise: form.value.premise.trim(),
    })
    showCreate.value = false
    router.push({ name: 'writer', params: { id: novel.id } })
  } catch (error) {
    createError.value = error instanceof Error ? error.message : '创建失败，请稍后重试'
  } finally {
    creating.value = false
  }
}

async function handleDelete(id: string, title: string) {
  if (!window.confirm(`确定删除《${title}》吗？删除后无法恢复。`)) return
  deletingId.value = id
  try {
    await store.removeNovel(id)
  } catch (error) {
    window.alert(error instanceof Error ? error.message : '删除失败，请稍后重试')
  } finally {
    deletingId.value = null
  }
}

function openRename(novel: Novel) {
  renamingNovel.value = novel
}

function openTags(novel: Novel) {
  taggingNovel.value = novel
}
</script>

<template>
  <div class="bookshelf">
    <header class="bookshelf-header">
      <div class="brand">
        <span class="brand-mark">墨</span>
        <div>
          <h1>墨语</h1>
          <p class="brand-sub">AI 小说创作台 · 从灵感到成书</p>
        </div>
      </div>
      <button class="btn btn-primary" type="button" @click="openCreate">+ 新建作品</button>
    </header>

    <main class="bookshelf-main">
      <section class="section-head">
        <h2>我的书架</h2>
        <span class="section-count">{{ store.loaded ? `${sortedNovels.length} 部作品` : '' }}</span>
      </section>

      <div v-if="store.loadError" class="empty-state">
        <p class="empty-title">加载失败</p>
        <p class="empty-desc">{{ store.loadError }}</p>
        <button class="btn btn-primary" type="button" @click="store.ensureLoaded()">重试</button>
      </div>

      <div v-else-if="!store.loaded" class="empty-state">
        <p class="empty-desc">正在加载书架…</p>
      </div>

      <div v-else-if="sortedNovels.length" class="novel-grid">
        <article v-for="novel in sortedNovels" :key="novel.id" class="novel-card">
          <button
            class="novel-card-main"
            type="button"
            @click="router.push({ name: 'writer', params: { id: novel.id } })"
          >
            <span class="novel-title">{{ novel.title }}</span>
            <div v-if="parseTags(novel.genre).length" class="novel-tags">
              <span v-for="tag in parseTags(novel.genre)" :key="tag" class="badge novel-genre">{{ tag }}</span>
            </div>
            <p class="novel-premise">{{ novel.premise || '还没有填写作品简介。' }}</p>
            <div class="novel-stats">
              <span>{{ novel.chapters.length }} 章</span>
              <span>{{ countNovelWords(novel) }} 字</span>
              <span>更新于 {{ formatDate(novel.updatedAt) }}</span>
            </div>
          </button>
          <footer class="novel-card-footer">
            <div class="novel-card-actions">
              <button
                class="btn btn-ghost btn-sm"
                type="button"
                @click="router.push({ name: 'writer', params: { id: novel.id } })"
              >
                开始写作
              </button>
              <button
                class="btn btn-ghost btn-sm"
                type="button"
                @click="router.push({ name: 'outline', params: { id: novel.id } })"
              >
                大纲
              </button>
              <button
                class="btn btn-ghost btn-sm"
                type="button"
                @click="openRename(novel)"
              >
                重命名
              </button>
              <button
                class="btn btn-ghost btn-sm"
                type="button"
                @click="openTags(novel)"
              >
                标签
              </button>
            </div>
            <button
              class="btn btn-danger btn-sm"
              type="button"
              :disabled="deletingId === novel.id"
              @click="handleDelete(novel.id, novel.title)"
            >
              {{ deletingId === novel.id ? '删除中…' : '删除' }}
            </button>
          </footer>
        </article>
      </div>

      <div v-else class="empty-state">
        <p class="empty-title">书架还空着</p>
        <p class="empty-desc">新建一部作品，写下第一句话，剩下的可以交给 AI 一起完成。</p>
        <button class="btn btn-primary" type="button" @click="openCreate">+ 新建作品</button>
      </div>
    </main>

    <BaseModal v-if="showCreate" title="新建作品" @close="showCreate = false">
      <form id="create-novel-form" class="create-form" @submit.prevent="submitCreate">
        <label class="field">
          <span class="field-label">作品名称</span>
          <input v-model="form.title" class="input" type="text" placeholder="例如：雾港来信" autofocus />
        </label>
        <div class="field">
          <span class="field-label">类型 / 标签（可选）</span>
          <TagEditor ref="createTagEditorRef" v-model="form.tags" :disabled="creating" />
        </div>
        <label class="field">
          <span class="field-label">故事简介 / 核心设定（可选）</span>
          <textarea
            v-model="form.premise"
            class="textarea"
            rows="4"
            placeholder="用几句话描述世界观、主线或主角，AI 续写时会参考这里。"
          />
        </label>
        <p v-if="createError" class="create-error">{{ createError }}</p>
      </form>
      <template #footer>
        <button class="btn" type="button" :disabled="creating" @click="showCreate = false">取消</button>
        <button
          class="btn btn-primary"
          type="submit"
          form="create-novel-form"
          :disabled="!form.title.trim() || creating"
        >
          {{ creating ? '创建中…' : '开始创作' }}
        </button>
      </template>
    </BaseModal>

    <RenameNovelModal
      v-if="renamingNovel"
      :novel="renamingNovel"
      @close="renamingNovel = null"
    />

    <EditTagsModal
      v-if="taggingNovel"
      :novel="taggingNovel"
      @close="taggingNovel = null"
    />
  </div>
</template>

<style scoped>
.bookshelf {
  min-height: 100%;
  max-width: 1120px;
  margin: 0 auto;
  padding: 36px 32px 64px;
}

.bookshelf-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 28px;
  border-bottom: 1px solid var(--border);
}

.brand {
  display: flex;
  align-items: center;
  gap: 14px;
}

.brand-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: var(--accent);
  color: #fffdf8;
  font-family: var(--font-serif);
  font-size: 22px;
  font-weight: 700;
}

.brand h1 {
  font-family: var(--font-serif);
  font-size: 22px;
  letter-spacing: 0.04em;
}

.brand-sub {
  color: var(--text-secondary);
  font-size: 12px;
}

.bookshelf-main {
  padding-top: 28px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.section-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.section-head h2 {
  font-size: 16px;
  font-weight: 600;
}

.section-count {
  color: var(--text-muted);
  font-size: 12px;
}

.novel-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(270px, 1fr));
  gap: 18px;
}

.novel-card {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg-elev);
  box-shadow: var(--shadow-sm);
  overflow: hidden;
  transition: transform 0.15s, box-shadow 0.15s, border-color 0.15s;
}

.novel-card:hover {
  transform: translateY(-2px);
  border-color: var(--accent);
  box-shadow: var(--shadow-md);
}

.novel-card-main {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 18px 18px 14px;
  border: none;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.novel-title {
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 700;
  color: var(--text);
}

.novel-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.novel-premise {
  display: -webkit-box;
  min-height: 42px;
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 13px;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.novel-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 4px;
  color: var(--text-muted);
  font-size: 12px;
}

.novel-card-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 8px 12px;
  border-top: 1px solid var(--border);
  background: var(--bg);
}

.novel-card-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
}

.btn-sm {
  padding: 5px 8px;
  font-size: 12px;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 72px 24px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-md);
  background: var(--bg-elev);
  text-align: center;
}

.empty-title {
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 700;
}

.empty-desc {
  max-width: 360px;
  color: var(--text-secondary);
  font-size: 13px;
}

.create-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.create-error {
  color: var(--danger);
  font-size: 12px;
}

@media (max-width: 640px) {
  .bookshelf {
    padding: 24px 18px 48px;
  }

  .bookshelf-header {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
