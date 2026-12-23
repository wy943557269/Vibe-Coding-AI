<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useNovelStore } from '../stores/novels'
import type { Novel, OutlineItem, OutlineVolume } from '../types'
import { countWords } from '../utils/format'
import { countOutlineItems } from '../utils/outline'
import { parseTags } from '../utils/tags'
import EditTagsModal from './EditTagsModal.vue'
import RenameNovelModal from './RenameNovelModal.vue'

const props = defineProps<{
  novel: Novel
}>()

const router = useRouter()
const store = useNovelStore()

const actionError = ref('')
const showRename = ref(false)
const showEditTags = ref(false)
const syncingItemId = ref<string | null>(null)
const syncedItemId = ref<string | null>(null)
let syncedTimer: number | null = null

const novelTags = computed(() => parseTags(props.novel.genre))
const outlineWordCount = computed(() => countWords(props.novel.outline))
const totalItemCount = computed(() => countOutlineItems(props.novel))

const chapterIdSet = computed(() => new Set(props.novel.chapters.map((chapter) => chapter.id)))

const saveStateText = computed(() => {
  if (store.saveError) return `保存失败：${store.saveError}`
  if (store.savingCount > 0) return '保存中…'
  return '已保存到服务器'
})

function touchOutline() {
  store.queueOutlineSave(props.novel.id)
}

function retrySave() {
  void store.flushOutlineSave(props.novel.id)
}

function validChapterId(item: OutlineItem): string | null {
  if (!item.chapterId || !chapterIdSet.value.has(item.chapterId)) return null
  return item.chapterId
}

function addVolume() {
  const index = props.novel.outlineVolumes.length + 1
  props.novel.outlineVolumes.push({
    id: crypto.randomUUID(),
    title: `第 ${index} 卷`,
    summary: '',
    items: [],
  })
  touchOutline()
}

function moveVolume(index: number, delta: -1 | 1) {
  const target = index + delta
  const list = props.novel.outlineVolumes
  if (target < 0 || target >= list.length) return
  const [moved] = list.splice(index, 1)
  if (!moved) return
  list.splice(target, 0, moved)
  touchOutline()
}

function removeVolume(volume: OutlineVolume) {
  const count = volume.items.length
  const tip = count > 0 ? `该卷下有 ${count} 条章纲，删除分卷会一并移除章纲（不会影响已创建的正式章节）。` : ''
  if (!window.confirm(`确定删除「${volume.title || '未命名分卷'}」吗？${tip}`)) return
  props.novel.outlineVolumes = props.novel.outlineVolumes.filter((entry) => entry.id !== volume.id)
  touchOutline()
}

function addItem(volume: OutlineVolume) {
  const nextNo = volume.items.length + 1
  volume.items.push({
    id: crypto.randomUUID(),
    title: `第 ${nextNo} 章`,
    summary: '',
    notes: '',
    chapterId: null,
  })
  touchOutline()
}

function moveItem(volume: OutlineVolume, index: number, delta: -1 | 1) {
  const target = index + delta
  if (target < 0 || target >= volume.items.length) return
  const [moved] = volume.items.splice(index, 1)
  if (!moved) return
  volume.items.splice(target, 0, moved)
  touchOutline()
}

function removeItem(volume: OutlineVolume, item: OutlineItem) {
  if (!window.confirm(`确定删除章纲「${item.title || '未命名章纲'}」吗？不会删除已关联的正式章节。`)) return
  volume.items = volume.items.filter((entry) => entry.id !== item.id)
  touchOutline()
}

function onChapterLinkChange(item: OutlineItem, event: Event) {
  const value = (event.target as HTMLSelectElement).value
  item.chapterId = value || null
  touchOutline()
}

function markSynced(itemId: string) {
  syncedItemId.value = itemId
  if (syncedTimer !== null) window.clearTimeout(syncedTimer)
  syncedTimer = window.setTimeout(() => {
    if (syncedItemId.value === itemId) syncedItemId.value = null
  }, 1800)
}

async function handleCreateChapter(volume: OutlineVolume, item: OutlineItem) {
  if (syncingItemId.value) return
  actionError.value = ''
  syncingItemId.value = item.id
  try {
    await store.createChapterFromOutline(props.novel.id, volume.id, item.id)
    markSynced(item.id)
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '生成章节失败，请稍后重试'
  } finally {
    syncingItemId.value = null
  }
}

async function handleSyncGoal(item: OutlineItem) {
  const chapterId = validChapterId(item)
  if (!chapterId || syncingItemId.value) return
  actionError.value = ''
  syncingItemId.value = item.id
  try {
    await store.syncOutlineToChapter(props.novel.id, chapterId, item.summary.trim())
    markSynced(item.id)
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '同步目标失败，请稍后重试'
  } finally {
    syncingItemId.value = null
  }
}

async function goBookshelf() {
  await store.flushPendingSaves()
  void router.push('/')
}

async function goWriter(chapterId?: string | null) {
  await store.flushPendingSaves()
  void router.push({
    name: 'writer',
    params: { id: props.novel.id },
    query: chapterId ? { chapter: chapterId } : undefined,
  })
}

onUnmounted(() => {
  if (syncedTimer !== null) window.clearTimeout(syncedTimer)
  void store.flushPendingSaves()
})
</script>

<template>
  <div class="outline-page">
    <header class="outline-header">
      <div class="outline-header-left">
        <button class="back-btn" type="button" @click="goBookshelf">← 返回书架</button>
        <div class="outline-title-wrap">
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
          <span class="badge">大纲</span>
          <div class="outline-tags">
            <span v-for="tag in novelTags" :key="tag" class="outline-tag">{{ tag }}</span>
            <button
              class="outline-tag-edit"
              type="button"
              :title="novelTags.length ? '编辑标签' : '添加标签'"
              @click="showEditTags = true"
            >
              {{ novelTags.length ? '✎' : '+ 标签' }}
            </button>
          </div>
        </div>
      </div>

      <div class="outline-header-right">
        <span class="save-state" :class="{ error: store.saveError }">{{ saveStateText }}</span>
        <button v-if="store.saveError" class="btn btn-sm" type="button" @click="retrySave">重试保存</button>
        <button class="btn btn-primary btn-sm" type="button" @click="goWriter()">进入写作台</button>
      </div>
    </header>

    <p v-if="actionError" class="action-error">{{ actionError }}</p>

    <main class="outline-main">
      <section class="panel master-outline">
        <div class="panel-head">
          <div>
            <h2>总纲</h2>
            <p class="panel-sub">记录故事主线、起承转合与核心转折，写作台 AI 会自动带入。</p>
          </div>
          <span class="meta-count">{{ outlineWordCount }} 字</span>
        </div>
        <textarea
          v-model="novel.outline"
          class="textarea master-textarea"
          placeholder="例如：&#10;起：主角发现异常事件，打破平静日常&#10;承：追查线索结识关键人物，逐步卷入核心冲突&#10;转：关键真相揭露，主角面临最大困境与抉择&#10;合：危机收束，完成人物弧光与主题呼应"
          @input="touchOutline"
        />
      </section>

      <section class="volumes-column">
        <div class="volumes-head">
          <div>
            <h2>分卷与章纲</h2>
            <p class="panel-sub">
              {{ novel.outlineVolumes.length }} 卷 · {{ totalItemCount }} 条章纲；关联章节后，写作台 AI 会自动带入对应章纲。
            </p>
          </div>
          <button class="btn btn-primary btn-sm" type="button" @click="addVolume">+ 新增分卷</button>
        </div>

        <div v-if="!novel.outlineVolumes.length" class="empty-state">
          <p class="empty-title">还没有分卷与章纲</p>
          <p class="empty-desc">先创建一个分卷（或阶段），再拆解每一章的核心剧情与伏笔安排。</p>
          <button class="btn btn-primary btn-sm" type="button" @click="addVolume">+ 新增分卷</button>
        </div>

        <article v-for="(volume, vIndex) in novel.outlineVolumes" :key="volume.id" class="volume-card">
          <header class="volume-header">
            <input
              v-model="volume.title"
              class="volume-title-input"
              type="text"
              placeholder="分卷 / 阶段标题，例如：第一卷 雾中来信"
              @input="touchOutline"
            />
            <div class="row-actions">
              <button
                class="icon-btn"
                type="button"
                title="上移分卷"
                :disabled="vIndex === 0"
                @click="moveVolume(vIndex, -1)"
              >
                ↑
              </button>
              <button
                class="icon-btn"
                type="button"
                title="下移分卷"
                :disabled="vIndex === novel.outlineVolumes.length - 1"
                @click="moveVolume(vIndex, 1)"
              >
                ↓
              </button>
              <button class="icon-btn danger-hover" type="button" title="删除分卷" @click="removeVolume(volume)">
                ✕
              </button>
            </div>
          </header>

          <textarea
            v-model="volume.summary"
            class="textarea volume-summary"
            rows="2"
            placeholder="本卷核心目标、主要矛盾或阶段收束（可选）"
            @input="touchOutline"
          />

          <div class="items-head">
            <span class="field-label">章纲（{{ volume.items.length }}）</span>
            <button class="btn btn-ghost btn-sm" type="button" @click="addItem(volume)">+ 添加章纲</button>
          </div>

          <p v-if="!volume.items.length" class="items-empty">本卷暂无章纲，点击「+ 添加章纲」开始拆解章节。</p>

          <div v-else class="item-list">
            <section v-for="(item, iIndex) in volume.items" :key="item.id" class="item-card">
              <div class="item-header">
                <span class="item-index">{{ String(iIndex + 1).padStart(2, '0') }}</span>
                <input
                  v-model="item.title"
                  class="item-title-input"
                  type="text"
                  placeholder="章纲标题"
                  @input="touchOutline"
                />
                <div class="row-actions">
                  <button
                    class="icon-btn"
                    type="button"
                    title="上移章纲"
                    :disabled="iIndex === 0"
                    @click="moveItem(volume, iIndex, -1)"
                  >
                    ↑
                  </button>
                  <button
                    class="icon-btn"
                    type="button"
                    title="下移章纲"
                    :disabled="iIndex === volume.items.length - 1"
                    @click="moveItem(volume, iIndex, 1)"
                  >
                    ↓
                  </button>
                  <button class="icon-btn danger-hover" type="button" title="删除章纲" @click="removeItem(volume, item)">
                    ✕
                  </button>
                </div>
              </div>

              <label class="field">
                <span class="field-label">剧情梗概</span>
                <textarea
                  v-model="item.summary"
                  class="textarea item-textarea"
                  rows="2"
                  placeholder="这一章发生的核心事件、冲突与推进"
                  @input="touchOutline"
                />
              </label>

              <label class="field">
                <span class="field-label">伏笔 / 备注</span>
                <textarea
                  v-model="item.notes"
                  class="textarea item-textarea"
                  rows="2"
                  placeholder="可选：要埋下或回收的伏笔、出场角色、情绪基调"
                  @input="touchOutline"
                />
              </label>

              <footer class="item-footer">
                <label class="link-select-wrap">
                  <span class="field-label">关联章节</span>
                  <select
                    class="input link-select"
                    :value="validChapterId(item) ?? ''"
                    @change="onChapterLinkChange(item, $event)"
                  >
                    <option value="">未关联章节</option>
                    <option v-for="chapter in novel.chapters" :key="chapter.id" :value="chapter.id">
                      {{ chapter.title || '未命名章节' }}
                    </option>
                  </select>
                </label>

                <div class="item-sync-actions">
                  <span v-if="syncedItemId === item.id" class="synced-hint">已同步</span>
                  <template v-if="validChapterId(item)">
                    <button
                      class="btn btn-sm"
                      type="button"
                      :disabled="syncingItemId === item.id"
                      title="将本条剧情梗概覆盖同步到关联章节的「本章目标」"
                      @click="handleSyncGoal(item)"
                    >
                      {{ syncingItemId === item.id ? '同步中…' : '同步目标' }}
                    </button>
                    <button class="btn btn-ghost btn-sm" type="button" @click="goWriter(validChapterId(item))">
                      去写作 →
                    </button>
                  </template>
                  <button
                    v-else
                    class="btn btn-sm"
                    type="button"
                    :disabled="syncingItemId === item.id"
                    title="在章节目录末尾新建一章，自动填入标题和本章目标并建立关联"
                    @click="handleCreateChapter(volume, item)"
                  >
                    {{ syncingItemId === item.id ? '生成中…' : '生成章节' }}
                  </button>
                </div>
              </footer>
            </section>
          </div>
        </article>
      </section>
    </main>

    <RenameNovelModal v-if="showRename" :novel="novel" @close="showRename = false" />
    <EditTagsModal v-if="showEditTags" :novel="novel" @close="showEditTags = false" />
  </div>
</template>

<style scoped>
.outline-page {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background: var(--bg);
}

.outline-header {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 28px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-elev);
}

.outline-header-left {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
}

.back-btn {
  padding: 6px 8px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
}

.back-btn:hover {
  background: var(--bg-subtle);
  color: var(--accent-strong);
}

.outline-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.outline-title-wrap h1 {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-serif);
  font-size: 18px;
}

.rename-btn {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  font-size: 13px;
}

.outline-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.outline-tag {
  padding: 1px 7px;
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--text-secondary);
  font-size: 11px;
  white-space: nowrap;
}

.outline-tag-edit {
  padding: 1px 7px;
  border: 1px dashed var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}

.outline-tag-edit:hover {
  border-color: var(--accent);
  color: var(--accent-strong);
}

.outline-header-right {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 10px;
}

.save-state {
  color: var(--text-muted);
  font-size: 12px;
  white-space: nowrap;
}

.save-state.error {
  color: var(--danger);
}

.action-error {
  margin: 12px 28px 0;
  padding: 10px 14px;
  border: 1px solid var(--danger);
  border-radius: var(--radius-sm);
  background: rgba(176, 69, 47, 0.08);
  color: var(--danger);
  font-size: 13px;
}

.outline-main {
  display: grid;
  grid-template-columns: minmax(300px, 380px) minmax(0, 1fr);
  align-items: start;
  gap: 24px;
  max-width: 1320px;
  width: 100%;
  margin: 0 auto;
  padding: 24px 28px 64px;
}

.panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 20px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg-elev);
  box-shadow: var(--shadow-sm);
}

.master-outline {
  position: sticky;
  top: 84px;
}

.panel-head,
.volumes-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.panel-head h2,
.volumes-head h2 {
  font-family: var(--font-serif);
  font-size: 17px;
}

.panel-sub {
  margin-top: 2px;
  color: var(--text-secondary);
  font-size: 12px;
}

.meta-count {
  flex-shrink: 0;
  color: var(--text-muted);
  font-size: 12px;
}

.master-textarea {
  min-height: 420px;
  font-family: var(--font-serif);
  font-size: 14px;
  line-height: 1.9;
}

.volumes-column {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 56px 24px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-md);
  background: var(--bg-elev);
  text-align: center;
}

.empty-title {
  font-family: var(--font-serif);
  font-size: 17px;
  font-weight: 700;
}

.empty-desc {
  max-width: 380px;
  color: var(--text-secondary);
  font-size: 13px;
}

.volume-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 20px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg-elev);
  box-shadow: var(--shadow-sm);
}

.volume-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.volume-title-input {
  flex: 1;
  min-width: 0;
  padding: 4px 0;
  border: none;
  border-bottom: 1px solid transparent;
  background: transparent;
  font-family: var(--font-serif);
  font-size: 17px;
  font-weight: 700;
  outline: none;
}

.volume-title-input:focus {
  border-bottom-color: var(--accent);
}

.row-actions {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 2px;
}

.icon-btn:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.danger-hover:hover:not(:disabled) {
  color: var(--danger);
}

.volume-summary {
  font-size: 13px;
  resize: vertical;
}

.items-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 6px;
  border-top: 1px solid var(--border);
}

.items-empty {
  padding: 14px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  font-size: 12px;
  text-align: center;
}

.item-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.item-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
}

.item-header {
  display: flex;
  align-items: center;
  gap: 8px;
}

.item-index {
  flex-shrink: 0;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--accent-soft);
  color: var(--accent-strong);
  font-size: 11px;
  font-weight: 600;
}

.item-title-input {
  flex: 1;
  min-width: 0;
  padding: 3px 6px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  font-weight: 600;
  font-size: 14px;
  outline: none;
}

.item-title-input:hover {
  border-color: var(--border);
}

.item-title-input:focus {
  border-color: var(--accent);
  background: var(--bg-elev);
}

.item-textarea {
  font-size: 13px;
}

.item-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 6px;
  border-top: 1px dashed var(--border);
}

.link-select-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.link-select {
  width: auto;
  min-width: 150px;
  max-width: 240px;
  padding: 5px 8px;
  font-size: 12px;
}

.item-sync-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.synced-hint {
  color: var(--success);
  font-size: 12px;
}

.btn-sm {
  padding: 5px 10px;
  font-size: 12px;
}

@media (max-width: 960px) {
  .outline-header {
    flex-direction: column;
    align-items: flex-start;
    padding: 12px 16px;
  }

  .outline-header-right {
    width: 100%;
    flex-wrap: wrap;
    justify-content: flex-end;
  }

  .outline-tags {
    display: none;
  }

  .action-error {
    margin: 12px 16px 0;
  }

  .outline-main {
    grid-template-columns: 1fr;
    padding: 16px 16px 48px;
  }

  .master-outline {
    position: static;
  }

  .master-textarea {
    min-height: 220px;
  }

  .link-select-wrap {
    width: 100%;
  }

  .link-select {
    flex: 1;
    max-width: none;
  }
}
</style>
