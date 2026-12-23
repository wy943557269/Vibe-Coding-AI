import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api, type NovelPatchInput } from '../services/api'
import type { Chapter, Novel } from '../types'
import { formatTags } from '../utils/tags'

const LEGACY_STORAGE_KEY = 'novel-ai:data:v1'
const SAVE_DELAY = 400
const MAX_UNDO_STEPS = 20

export const useNovelStore = defineStore('novels', () => {
  const novels = ref<Novel[]>([])
  const loaded = ref(false)
  const loading = ref(false)
  const loadError = ref('')
  const savingCount = ref(0)
  const saveError = ref('')
  // 仅在内存中保留 AI 应用前的正文快照，用于一键撤销
  const undoStacks = ref<Record<string, string[]>>({})

  let loadPromise: Promise<void> | null = null
  const saveTimers = new Map<string, number>()
  const outlineSaveTimers = new Map<string, number>()

  function ensureLoaded(): Promise<void> {
    if (loaded.value) return Promise.resolve()
    if (!loadPromise) {
      loadPromise = doLoad().finally(() => {
        loadPromise = null
      })
    }
    return loadPromise
  }

  async function doLoad() {
    loading.value = true
    loadError.value = ''
    try {
      await migrateLegacyLocalData()
      novels.value = await api.listNovels()
      loaded.value = true
    } catch (error) {
      loadError.value = error instanceof Error ? error.message : '加载作品失败'
    } finally {
      loading.value = false
    }
  }

  /** 把旧版存在浏览器 localStorage 里的作品迁移到数据库，成功后删除本地缓存 */
  async function migrateLegacyLocalData() {
    let raw: string | null = null
    try {
      raw = localStorage.getItem(LEGACY_STORAGE_KEY)
    } catch {
      return
    }
    if (!raw) return
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      localStorage.removeItem(LEGACY_STORAGE_KEY)
      return
    }
    if (Array.isArray(parsed) && parsed.length > 0) {
      await api.importNovels(parsed as Novel[])
    }
    localStorage.removeItem(LEGACY_STORAGE_KEY)
  }

  function getNovel(id: string): Novel | undefined {
    return novels.value.find((novel) => novel.id === id)
  }

  async function createNovel(input: { title: string; genre: string; premise: string }): Promise<Novel> {
    const novel = await api.createNovel(input)
    novels.value.unshift(novel)
    return novel
  }

  async function removeNovel(id: string) {
    await api.deleteNovel(id)
    novels.value = novels.value.filter((novel) => novel.id !== id)
  }

  async function updateNovelMeta(id: string, patch: NovelPatchInput) {
    const updated = await api.updateNovel(id, patch)
    const existing = getNovel(id)
    if (!existing) return
    existing.title = updated.title
    existing.genre = updated.genre
    existing.premise = updated.premise
    existing.worldview = updated.worldview
    existing.outline = updated.outline
    existing.outlineVolumes = updated.outlineVolumes
    existing.characters = updated.characters
    existing.updatedAt = updated.updatedAt
  }

  /** 仅重命名作品标题，避免覆盖大纲或设定中尚未落盘的本地草稿 */
  async function renameNovel(id: string, title: string): Promise<Novel | undefined> {
    const trimmed = title.trim()
    if (!trimmed) throw new Error('作品名称不能为空')
    const updated = await api.updateNovel(id, { title: trimmed })
    const existing = getNovel(id)
    if (!existing) return updated
    existing.title = updated.title
    existing.updatedAt = Math.max(existing.updatedAt, updated.updatedAt)
    return existing
  }

  /** 仅更新作品标签（genre），避免覆盖大纲或设定中尚未落盘的本地草稿 */
  async function updateNovelTags(id: string, tags: string[]): Promise<Novel | undefined> {
    const genre = formatTags(tags)
    const updated = await api.updateNovel(id, { genre })
    const existing = getNovel(id)
    if (!existing) return updated
    existing.genre = updated.genre
    existing.updatedAt = Math.max(existing.updatedAt, updated.updatedAt)
    return existing
  }

  /** 大纲编辑后延迟合并保存到数据库 */
  function queueOutlineSave(novelId: string) {
    const timer = outlineSaveTimers.get(novelId)
    if (timer !== undefined) window.clearTimeout(timer)
    outlineSaveTimers.set(
      novelId,
      window.setTimeout(() => {
        void flushOutlineSave(novelId)
      }, SAVE_DELAY),
    )
    const novel = getNovel(novelId)
    if (novel) novel.updatedAt = Date.now()
  }

  async function flushOutlineSave(novelId: string) {
    const timer = outlineSaveTimers.get(novelId)
    if (timer !== undefined) window.clearTimeout(timer)
    outlineSaveTimers.delete(novelId)
    const novel = getNovel(novelId)
    if (!novel) return
    savingCount.value += 1
    saveError.value = ''
    try {
      const saved = await api.updateNovel(novelId, {
        outline: novel.outline,
        outlineVolumes: novel.outlineVolumes,
      })
      novel.updatedAt = Math.max(novel.updatedAt, saved.updatedAt)
    } catch (error) {
      saveError.value = error instanceof Error ? error.message : '大纲保存失败'
    } finally {
      savingCount.value -= 1
    }
  }

  /** 从章纲节点一键创建正式章节并建立关联 */
  async function createChapterFromOutline(novelId: string, volumeId: string, itemId: string): Promise<Chapter | undefined> {
    const novel = getNovel(novelId)
    const volume = novel?.outlineVolumes.find((entry) => entry.id === volumeId)
    const item = volume?.items.find((entry) => entry.id === itemId)
    if (!novel || !item) return
    const title = item.title.trim() || `第 ${novel.chapters.length + 1} 章`
    const goal = item.summary.trim()
    let chapter = await api.createChapter(novelId, { title })
    if (goal) {
      chapter = await api.updateChapter(novelId, chapter.id, { goal })
    }
    novel.chapters.push(chapter)
    item.chapterId = chapter.id
    novel.updatedAt = Math.max(novel.updatedAt, chapter.updatedAt)
    await flushOutlineSave(novelId)
    return chapter
  }

  /** 将章纲剧情梗概同步至关联章节的「本章目标」 */
  async function syncOutlineToChapter(novelId: string, chapterId: string, goal: string): Promise<Chapter | undefined> {
    const novel = getNovel(novelId)
    const chapter = findChapter(novelId, chapterId)
    if (!novel || !chapter) return
    const updated = await api.updateChapter(novelId, chapterId, { goal })
    chapter.goal = updated.goal
    chapter.updatedAt = updated.updatedAt
    novel.updatedAt = Math.max(novel.updatedAt, updated.updatedAt)
    return updated
  }

  async function addChapter(novelId: string): Promise<Chapter | undefined> {
    const novel = getNovel(novelId)
    if (!novel) return
    const chapter = await api.createChapter(novelId, { title: `第 ${novel.chapters.length + 1} 章` })
    novel.chapters.push(chapter)
    novel.updatedAt = Date.now()
    return chapter
  }

  async function removeChapter(novelId: string, chapterId: string) {
    const novel = getNovel(novelId)
    if (!novel || novel.chapters.length <= 1) return
    await api.deleteChapter(novelId, chapterId)
    novel.chapters = novel.chapters.filter((chapter) => chapter.id !== chapterId)
    for (const volume of novel.outlineVolumes) {
      for (const item of volume.items) {
        if (item.chapterId === chapterId) item.chapterId = null
      }
    }
    delete undoStacks.value[chapterId]
    novel.updatedAt = Date.now()
  }

  /** 章节内容编辑后延迟合并保存到数据库 */
  function queueChapterSave(novelId: string, chapterId: string) {
    const key = `${novelId}:${chapterId}`
    const timer = saveTimers.get(key)
    if (timer !== undefined) window.clearTimeout(timer)
    saveTimers.set(
      key,
      window.setTimeout(() => {
        void flushChapterSave(novelId, chapterId)
      }, SAVE_DELAY),
    )
    const novel = getNovel(novelId)
    if (novel) novel.updatedAt = Date.now()
  }

  async function flushChapterSave(novelId: string, chapterId: string) {
    saveTimers.delete(`${novelId}:${chapterId}`)
    const chapter = findChapter(novelId, chapterId)
    const novel = getNovel(novelId)
    if (!chapter || !novel) return
    savingCount.value += 1
    saveError.value = ''
    try {
      const saved = await api.updateChapter(novelId, chapterId, {
        title: chapter.title,
        content: chapter.content,
        goal: chapter.goal,
        summary: chapter.summary,
      })
      chapter.updatedAt = saved.updatedAt
      novel.updatedAt = Math.max(novel.updatedAt, saved.updatedAt)
    } catch (error) {
      saveError.value = error instanceof Error ? error.message : '保存失败'
    } finally {
      savingCount.value -= 1
    }
  }

  async function flushPendingSaves() {
    const chapterKeys = [...saveTimers.keys()]
    const outlineIds = [...outlineSaveTimers.keys()]
    await Promise.all([
      ...chapterKeys.map((key) => {
        const timer = saveTimers.get(key)
        if (timer !== undefined) window.clearTimeout(timer)
        saveTimers.delete(key)
        const [novelId, chapterId] = key.split(':')
        if (!novelId || !chapterId) return Promise.resolve()
        return flushChapterSave(novelId, chapterId)
      }),
      ...outlineIds.map((novelId) => flushOutlineSave(novelId)),
    ])
  }

  function applyChapterContent(novelId: string, chapterId: string, content: string) {
    const chapter = findChapter(novelId, chapterId)
    if (!chapter) return
    const stack = undoStacks.value[chapterId] ?? []
    stack.push(chapter.content)
    if (stack.length > MAX_UNDO_STEPS) stack.shift()
    undoStacks.value[chapterId] = stack
    chapter.content = content
    queueChapterSave(novelId, chapterId)
  }

  function undoChapterContent(novelId: string, chapterId: string): boolean {
    const chapter = findChapter(novelId, chapterId)
    const stack = undoStacks.value[chapterId]
    if (!chapter || !stack?.length) return false
    const previous = stack.pop()
    if (previous === undefined) return false
    chapter.content = previous
    queueChapterSave(novelId, chapterId)
    return true
  }

  function canUndo(chapterId: string): boolean {
    return (undoStacks.value[chapterId]?.length ?? 0) > 0
  }

  function findChapter(novelId: string, chapterId: string): Chapter | undefined {
    return getNovel(novelId)?.chapters.find((chapter) => chapter.id === chapterId)
  }

  return {
    novels,
    loaded,
    loading,
    loadError,
    savingCount,
    saveError,
    ensureLoaded,
    getNovel,
    createNovel,
    removeNovel,
    updateNovelMeta,
    renameNovel,
    updateNovelTags,
    queueOutlineSave,
    flushOutlineSave,
    createChapterFromOutline,
    syncOutlineToChapter,
    addChapter,
    removeChapter,
    queueChapterSave,
    flushPendingSaves,
    applyChapterContent,
    undoChapterContent,
    canUndo,
  }
})
