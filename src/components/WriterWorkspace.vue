<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { AiNotConfiguredError, streamAi } from '../services/ai'
import { useAiConfigStore } from '../stores/aiConfig'
import { useNovelStore } from '../stores/novels'
import type { AiRequestContext, Chapter, Novel } from '../types'
import { exportNovelAsText } from '../utils/export'
import { countNovelWords, countWords } from '../utils/format'
import { findChapterOutline } from '../utils/outline'
import { parseTags } from '../utils/tags'
import AiAssistantPanel from './AiAssistantPanel.vue'
import EditTagsModal from './EditTagsModal.vue'
import NovelSettingsModal from './NovelSettingsModal.vue'
import RenameNovelModal from './RenameNovelModal.vue'

const props = defineProps<{
  novel: Novel
}>()

const route = useRoute()
const router = useRouter()
const store = useNovelStore()
const aiConfigStore = useAiConfigStore()

const fallbackChapter: Chapter = {
  id: '__fallback__',
  title: '',
  content: '',
  goal: '',
  summary: '',
  createdAt: 0,
  updatedAt: 0,
}

function resolveInitialChapterId(): string {
  const queryId = typeof route.query.chapter === 'string' ? route.query.chapter : ''
  if (queryId && props.novel.chapters.some((chapter) => chapter.id === queryId)) {
    return queryId
  }
  return props.novel.chapters[0]?.id ?? ''
}

const activeChapterId = ref(resolveInitialChapterId())
const showSettings = ref(false)
const showRename = ref(false)
const showEditTags = ref(false)
const showPlan = ref(true)
const aiPanelRef = ref<InstanceType<typeof AiAssistantPanel> | null>(null)
const editorRef = ref<HTMLTextAreaElement | null>(null)
const selection = ref({ start: 0, end: 0 })
const summaryLoading = ref(false)
const summaryError = ref('')
const summaryNeedsConfig = ref(false)
let summaryController: AbortController | null = null

const novelTags = computed(() => parseTags(props.novel.genre))

const currentChapter = computed<Chapter>(() => {
  const chapters = props.novel.chapters
  return chapters.find((chapter) => chapter.id === activeChapterId.value) ?? chapters[0] ?? fallbackChapter
})

const selectedText = computed(() => {
  const { start, end } = selection.value
  if (end <= start) return ''
  return currentChapter.value.content.slice(start, end)
})

const previousSummaries = computed(() => {
  const chapters = props.novel.chapters
  const index = chapters.findIndex((chapter) => chapter.id === currentChapter.value.id)
  if (index <= 0) return []
  return chapters
    .slice(0, index)
    .filter((chapter) => chapter.summary.trim())
    .map((chapter) => ({ title: chapter.title || '未命名章节', summary: chapter.summary.trim() }))
})

watch(
  () => props.novel.id,
  () => {
    summaryController?.abort()
    activeChapterId.value = resolveInitialChapterId()
    selection.value = { start: 0, end: 0 }
  },
)

watch(
  () => route.query.chapter,
  (chapterId) => {
    if (typeof chapterId !== 'string' || !chapterId) return
    if (chapterId === activeChapterId.value) return
    if (props.novel.chapters.some((chapter) => chapter.id === chapterId)) {
      selectChapter(chapterId)
    }
  },
)

const saveStateText = computed(() => {
  if (store.saveError) return `保存失败：${store.saveError}`
  if (store.savingCount > 0) return '保存中…'
  return '已保存到服务器'
})

async function goBookshelf() {
  summaryController?.abort()
  await store.flushPendingSaves()
  void router.push('/')
}

async function goOutline() {
  summaryController?.abort()
  await store.flushPendingSaves()
  void router.push({ name: 'outline', params: { id: props.novel.id } })
}

function selectChapter(id: string) {
  summaryController?.abort()
  void store.flushPendingSaves()
  activeChapterId.value = id
  selection.value = { start: 0, end: 0 }
}

async function handleAddChapter() {
  try {
    const chapter = await store.addChapter(props.novel.id)
    if (chapter) selectChapter(chapter.id)
  } catch (error) {
    window.alert(error instanceof Error ? error.message : '新增章节失败，请稍后重试')
  }
}

async function handleRemoveChapter(chapter: Chapter) {
  if (props.novel.chapters.length <= 1) return
  if (!window.confirm(`确定删除「${chapter.title || '未命名章节'}」吗？`)) return
  const removingActive = chapter.id === currentChapter.value.id
  try {
    await store.removeChapter(props.novel.id, chapter.id)
    if (removingActive) {
      selectChapter(props.novel.chapters[0]?.id ?? '')
    }
  } catch (error) {
    window.alert(error instanceof Error ? error.message : '删除章节失败，请稍后重试')
  }
}

function syncSelection() {
  const el = editorRef.value
  if (!el) return
  selection.value = { start: el.selectionStart, end: el.selectionEnd }
}

function touchCurrentChapter() {
  store.queueChapterSave(props.novel.id, currentChapter.value.id)
}

function onEditorInput() {
  touchCurrentChapter()
  syncSelection()
}

function handleExport() {
  exportNovelAsText(props.novel)
}

async function handleApply(text: string, mode: 'append' | 'replace') {
  const chapter = currentChapter.value
  if (mode === 'append') {
    const base = chapter.content.trimEnd()
    const nextContent = base ? `${base}\n\n${text}` : text
    store.applyChapterContent(props.novel.id, chapter.id, nextContent)
    await nextTick()
    const el = editorRef.value
    if (el) el.scrollTop = el.scrollHeight
  } else {
    const { start, end } = selection.value
    if (end <= start) return
    const nextContent = chapter.content.slice(0, start) + text + chapter.content.slice(end)
    store.applyChapterContent(props.novel.id, chapter.id, nextContent)
    const caret = start + text.length
    selection.value = { start: caret, end: caret }
    await nextTick()
    const el = editorRef.value
    if (el) {
      el.focus()
      el.setSelectionRange(caret, caret)
    }
  }
}

function handleUndo() {
  const chapter = currentChapter.value
  if (!store.undoChapterContent(props.novel.id, chapter.id)) return
  selection.value = { start: 0, end: 0 }
}

async function generateSummary() {
  const chapter = currentChapter.value
  if (summaryLoading.value || !chapter.content.trim()) return
  if (!aiConfigStore.loaded) {
    await aiConfigStore.load()
  }
  if (!aiConfigStore.configured) {
    summaryNeedsConfig.value = true
    summaryError.value = '尚未配置 AI 模型，请先选择生成方式（Gemini 网页版或 OpenAI 兼容接口）。'
    aiPanelRef.value?.openSettings()
    return
  }

  summaryLoading.value = true
  summaryError.value = ''
  summaryNeedsConfig.value = false
  summaryController = new AbortController()
  const originalSummary = chapter.summary
  chapter.summary = ''

  const ctx: AiRequestContext = {
    action: 'summary',
    instruction: '',
    novel: {
      title: props.novel.title,
      genre: props.novel.genre,
      premise: props.novel.premise,
      worldview: props.novel.worldview,
      outline: props.novel.outline,
      outlineVolumes: props.novel.outlineVolumes,
      characters: props.novel.characters,
    },
    chapterTitle: chapter.title,
    chapterGoal: chapter.goal.trim(),
    chapterOutline: findChapterOutline(props.novel, chapter.id),
    previousSummaries: previousSummaries.value,
    content: chapter.content,
    selection: '',
  }

  try {
    for await (const piece of streamAi(ctx, { signal: summaryController.signal })) {
      chapter.summary += piece
    }
    store.queueChapterSave(props.novel.id, chapter.id)
  } catch (error) {
    chapter.summary = originalSummary
    if (error instanceof AiNotConfiguredError) {
      summaryNeedsConfig.value = true
      summaryError.value = error.message
      void aiConfigStore.load(true)
      aiPanelRef.value?.openSettings()
    } else if (!(error instanceof DOMException && error.name === 'AbortError')) {
      summaryError.value = error instanceof Error ? error.message : '生成摘要失败，请稍后重试。'
    }
  } finally {
    summaryLoading.value = false
    summaryController = null
  }
}

onMounted(() => {
  void aiConfigStore.load()
})

onUnmounted(() => {
  summaryController?.abort()
  void store.flushPendingSaves()
})
</script>

<template>
  <div class="workspace">
    <aside class="chapter-sidebar">
      <button class="back-btn" type="button" @click="goBookshelf">← 返回书架</button>

      <div class="novel-info">
        <div class="novel-title-row">
          <h1>{{ novel.title }}</h1>
          <button
            class="icon-btn rename-btn"
            type="button"
            title="重命名作品"
            aria-label="重命名作品"
            @click="showRename = true"
          >
            ✎
          </button>
        </div>
        <div class="novel-tags-row">
          <span v-for="tag in novelTags" :key="tag" class="badge">{{ tag }}</span>
          <button
            class="tag-manage-btn"
            type="button"
            :title="novelTags.length ? '添加或修改标签' : '添加标签'"
            @click="showEditTags = true"
          >
            {{ novelTags.length ? '✎ 标签' : '+ 添加标签' }}
          </button>
        </div>
      </div>

      <div class="chapter-list-header">
        <span>章节目录</span>
        <button class="icon-btn" type="button" title="新增章节" @click="handleAddChapter">＋</button>
      </div>

      <ul class="chapter-list">
        <li v-for="(chapter, index) in novel.chapters" :key="chapter.id">
          <div
            class="chapter-item"
            :class="{ active: chapter.id === currentChapter.id }"
            role="button"
            tabindex="0"
            @click="selectChapter(chapter.id)"
            @keydown.enter="selectChapter(chapter.id)"
          >
            <div class="chapter-item-main">
              <span class="chapter-item-title">{{ chapter.title || '未命名章节' }}</span>
              <span class="chapter-item-meta">
                第 {{ index + 1 }} 章 · {{ countWords(chapter.content) }} 字
                <span v-if="chapter.goal.trim()" class="chapter-flag" title="已设置本章目标">◎ 目标</span>
              </span>
            </div>
            <button
              v-if="novel.chapters.length > 1"
              class="icon-btn chapter-remove"
              type="button"
              title="删除章节"
              @click.stop="handleRemoveChapter(chapter)"
            >
              ✕
            </button>
          </div>
        </li>
      </ul>

      <footer class="sidebar-footer">
        <div class="sidebar-actions">
          <button class="btn btn-ghost btn-sm" type="button" @click="goOutline">大纲</button>
          <button class="btn btn-ghost btn-sm" type="button" @click="showSettings = true">设定</button>
          <button class="btn btn-ghost btn-sm" type="button" @click="handleExport">导出</button>
        </div>
        <span class="total-words">全书 {{ countNovelWords(novel) }} 字</span>
      </footer>
    </aside>

    <main class="editor">
      <header class="editor-header">
        <input
          v-model="currentChapter.title"
          class="chapter-title-input"
          type="text"
          placeholder="章节标题"
          @input="touchCurrentChapter"
        />
        <div class="editor-header-meta">
          <span class="save-state" :class="{ error: store.saveError }">{{ saveStateText }}</span>
          <button class="btn btn-ghost btn-sm" type="button" @click="showPlan = !showPlan">
            {{ showPlan ? '收起规划' : '章节规划' }}
          </button>
        </div>
      </header>

      <section v-if="showPlan" class="plan-panel">
        <div class="field">
          <span class="field-label">本章目标 / 剧情提示（AI 写本章时会参考）</span>
          <textarea
            v-model="currentChapter.goal"
            class="textarea"
            rows="2"
            placeholder="这一章要推进什么？例如：林昭带着旧信去旧书店找沈雾，试探对方是否知情"
            @input="touchCurrentChapter"
          />
        </div>
        <div class="field">
          <div class="summary-head">
            <span class="field-label">本章摘要（会作为后续章节的前情提要）</span>
            <button
              class="btn btn-ghost btn-sm"
              type="button"
              :disabled="summaryLoading || !currentChapter.content.trim()"
              :title="currentChapter.content.trim() ? '根据本章正文生成摘要' : '先在正文中写一些内容'"
              @click="generateSummary"
            >
              {{ summaryLoading ? '生成中…' : 'AI 生成摘要' }}
            </button>
          </div>
          <textarea
            v-model="currentChapter.summary"
            class="textarea"
            rows="2"
            placeholder="一句话概括本章发生了什么，写后续章节时 AI 会自动带入"
            @input="touchCurrentChapter"
          />
          <p v-if="summaryError" class="plan-error">
            <span>{{ summaryError }}</span>
            <button
              v-if="summaryNeedsConfig"
              class="plan-error-link"
              type="button"
              @click="aiPanelRef?.openSettings()"
            >
              前往配置
            </button>
          </p>
        </div>
      </section>

      <textarea
        ref="editorRef"
        v-model="currentChapter.content"
        class="editor-textarea"
        placeholder="从这里开始写下第一句话……"
        spellcheck="false"
        @input="onEditorInput"
        @select="syncSelection"
        @mouseup="syncSelection"
        @keyup="syncSelection"
      />

      <footer class="editor-footer">
        <span>本章 {{ countWords(currentChapter.content) }} 字</span>
        <span v-if="selectedText" class="selection-info">已选 {{ countWords(selectedText) }} 字</span>
        <button v-if="store.canUndo(currentChapter.id)" class="btn btn-ghost btn-sm undo-btn" type="button" @click="handleUndo">
          撤销 AI 应用
        </button>
      </footer>
    </main>

    <AiAssistantPanel
      ref="aiPanelRef"
      :novel="novel"
      :chapter="currentChapter"
      :selection="selectedText"
      @apply="handleApply"
    />

    <NovelSettingsModal v-if="showSettings" :novel="novel" @close="showSettings = false" />
    <RenameNovelModal v-if="showRename" :novel="novel" @close="showRename = false" />
    <EditTagsModal v-if="showEditTags" :novel="novel" @close="showEditTags = false" />
  </div>
</template>

<style scoped>
.workspace {
  display: flex;
  height: 100vh;
  overflow: hidden;
}

.chapter-sidebar {
  display: flex;
  flex-direction: column;
  width: 244px;
  flex-shrink: 0;
  height: 100%;
  border-right: 1px solid var(--border);
  background: var(--bg-elev);
}

.back-btn {
  padding: 14px 16px 8px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.back-btn:hover {
  color: var(--accent-strong);
}

.novel-info {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 4px 16px 14px;
  border-bottom: 1px solid var(--border);
}

.novel-title-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
}

.novel-info h1 {
  flex: 1;
  min-width: 0;
  font-family: var(--font-serif);
  font-size: 18px;
  line-height: 1.35;
  word-break: break-all;
}

.rename-btn {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  font-size: 13px;
}

.novel-tags-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.tag-manage-btn {
  padding: 2px 8px;
  border: 1px dashed var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.6;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}

.tag-manage-btn:hover {
  border-color: var(--accent);
  color: var(--accent-strong);
}

.chapter-list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 10px 6px 16px;
  color: var(--text-muted);
  font-size: 12px;
}

.chapter-list {
  flex: 1;
  margin: 0;
  padding: 0 8px;
  list-style: none;
  overflow-y: auto;
}

.chapter-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 9px 8px 9px 10px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background 0.15s;
}

.chapter-item:hover {
  background: var(--bg-subtle);
}

.chapter-item.active {
  background: var(--accent-soft);
}

.chapter-item-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.chapter-item-title {
  overflow: hidden;
  color: var(--text);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chapter-item.active .chapter-item-title {
  color: var(--accent-strong);
  font-weight: 600;
}

.chapter-item-meta {
  color: var(--text-muted);
  font-size: 11px;
}

.chapter-flag {
  margin-left: 4px;
  color: var(--accent-strong);
}

.chapter-remove {
  width: 22px;
  height: 22px;
  font-size: 11px;
  opacity: 0;
}

.chapter-item:hover .chapter-remove,
.chapter-item.active .chapter-remove {
  opacity: 1;
}

.sidebar-footer {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px 10px;
  border-top: 1px solid var(--border);
}

.sidebar-actions {
  display: flex;
  justify-content: space-between;
  gap: 4px;
}

.total-words {
  padding: 0 8px;
  color: var(--text-muted);
  font-size: 11px;
}

.btn-sm {
  padding: 5px 10px;
  font-size: 12px;
}

.editor {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  height: 100%;
  background: var(--bg);
}

.editor-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 32px 12px;
}

.chapter-title-input {
  flex: 1;
  min-width: 0;
  padding: 4px 0;
  border: none;
  border-bottom: 1px solid transparent;
  background: transparent;
  color: var(--text);
  font-family: var(--font-serif);
  font-size: 22px;
  font-weight: 700;
  outline: none;
  transition: border-color 0.15s;
}

.chapter-title-input::placeholder {
  color: var(--text-muted);
}

.chapter-title-input:focus {
  border-bottom-color: var(--accent);
}

.editor-header-meta {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 8px;
}

.save-state {
  color: var(--text-muted);
  font-size: 11px;
}

.save-state.error {
  color: var(--danger);
}

.plan-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 32px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-elev);
}

.plan-panel .textarea {
  resize: none;
  font-size: 13px;
}

.summary-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.plan-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  color: var(--danger);
  font-size: 12px;
}

.plan-error-link {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--accent-strong);
  font-size: 12px;
  text-decoration: underline;
  cursor: pointer;
}

.editor-textarea {
  flex: 1;
  width: 100%;
  padding: 16px 32px 24px;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: var(--font-serif);
  font-size: 16px;
  line-height: 2;
  outline: none;
  resize: none;
}

.editor-textarea::placeholder {
  color: var(--text-muted);
}

.editor-footer {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 8px 32px;
  border-top: 1px solid var(--border);
  color: var(--text-muted);
  font-size: 12px;
}

.selection-info {
  color: var(--accent-strong);
}

.undo-btn {
  margin-left: auto;
  color: var(--accent-strong);
}

@media (max-width: 960px) {
  .workspace {
    flex-direction: column;
    height: auto;
    min-height: 100vh;
    overflow: visible;
  }

  .chapter-sidebar {
    width: 100%;
    height: auto;
    border-right: none;
    border-bottom: 1px solid var(--border);
  }

  .chapter-list {
    max-height: 160px;
  }

  .editor {
    min-height: 60vh;
  }

  .editor-header,
  .plan-panel,
  .editor-textarea,
  .editor-footer {
    padding-left: 18px;
    padding-right: 18px;
  }
}
</style>
