import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { Chapter, Character, Novel, OutlineVolume } from '../src/types/index.ts'

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const dataDir = path.resolve(currentDir, '../data')
fs.mkdirSync(dataDir, { recursive: true })

export const db = new Database(path.join(dataDir, 'novel-ai.db'))
db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')

db.exec(`
  CREATE TABLE IF NOT EXISTS novels (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    genre TEXT NOT NULL DEFAULT '',
    premise TEXT NOT NULL DEFAULT '',
    worldview TEXT NOT NULL DEFAULT '',
    outline TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS outline_volumes (
    novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (novel_id, id)
  );

  CREATE TABLE IF NOT EXISTS outline_items (
    novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    volume_id TEXT NOT NULL,
    id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    chapter_id TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (novel_id, id),
    FOREIGN KEY (novel_id, volume_id) REFERENCES outline_volumes(novel_id, id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS characters (
    novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (novel_id, id)
  );

  CREATE TABLE IF NOT EXISTS chapters (
    novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    goal TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (novel_id, id)
  );

  CREATE INDEX IF NOT EXISTS idx_characters_novel ON characters(novel_id);
  CREATE INDEX IF NOT EXISTS idx_chapters_novel ON chapters(novel_id);
  CREATE INDEX IF NOT EXISTS idx_outline_volumes_novel ON outline_volumes(novel_id);
  CREATE INDEX IF NOT EXISTS idx_outline_items_novel_volume ON outline_items(novel_id, volume_id);

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`)

// 兼容已有数据库：若 novels 表缺少 outline 列则幂等补齐
const novelColumns = db.prepare('PRAGMA table_info(novels)').all() as { name: string }[]
if (!novelColumns.some((column) => column.name === 'outline')) {
  db.exec("ALTER TABLE novels ADD COLUMN outline TEXT NOT NULL DEFAULT ''")
}

export interface NovelPatch {
  title?: string
  genre?: string
  premise?: string
  worldview?: string
  outline?: string
  outlineVolumes?: OutlineVolume[]
  characters?: Character[]
}

export interface ChapterPatch {
  title?: string
  content?: string
  goal?: string
  summary?: string
}

interface NovelRow {
  id: string
  title: string
  genre: string
  premise: string
  worldview: string
  outline: string
  created_at: number
  updated_at: number
}

interface OutlineVolumeRow {
  novel_id: string
  id: string
  title: string
  summary: string
  position: number
}

interface OutlineItemRow {
  novel_id: string
  volume_id: string
  id: string
  title: string
  summary: string
  notes: string
  chapter_id: string | null
  position: number
}

interface CharacterRow {
  novel_id: string
  id: string
  name: string
  role: string
  description: string
  position: number
}

interface ChapterRow {
  novel_id: string
  id: string
  title: string
  content: string
  goal: string
  summary: string
  position: number
  created_at: number
  updated_at: number
}

function rowToChapter(row: ChapterRow): Chapter {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    goal: row.goal,
    summary: row.summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function replaceOutlineVolumes(novelId: string, volumes: OutlineVolume[]) {
  db.prepare('DELETE FROM outline_items WHERE novel_id = ?').run(novelId)
  db.prepare('DELETE FROM outline_volumes WHERE novel_id = ?').run(novelId)

  const insertVolume = db.prepare(
    'INSERT INTO outline_volumes (novel_id, id, title, summary, position) VALUES (?, ?, ?, ?, ?)',
  )
  const insertItem = db.prepare(
    `INSERT INTO outline_items (novel_id, volume_id, id, title, summary, notes, chapter_id, position)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )

  volumes.forEach((volume, volumeIndex) => {
    insertVolume.run(novelId, volume.id, volume.title, volume.summary, volumeIndex)
    volume.items.forEach((item, itemIndex) => {
      insertItem.run(novelId, volume.id, item.id, item.title, item.summary, item.notes, item.chapterId ?? null, itemIndex)
    })
  })
}

function rowToNovel(row: NovelRow): Novel {
  const characterRows = db
    .prepare('SELECT * FROM characters WHERE novel_id = ? ORDER BY position ASC')
    .all(row.id) as CharacterRow[]
  const chapterRows = db
    .prepare('SELECT * FROM chapters WHERE novel_id = ? ORDER BY position ASC')
    .all(row.id) as ChapterRow[]
  const volumeRows = db
    .prepare('SELECT * FROM outline_volumes WHERE novel_id = ? ORDER BY position ASC')
    .all(row.id) as OutlineVolumeRow[]
  const itemRows = db
    .prepare('SELECT * FROM outline_items WHERE novel_id = ? ORDER BY position ASC')
    .all(row.id) as OutlineItemRow[]

  const itemsByVolume = new Map<string, OutlineVolume['items']>()
  for (const item of itemRows) {
    const list = itemsByVolume.get(item.volume_id) ?? []
    list.push({
      id: item.id,
      title: item.title,
      summary: item.summary,
      notes: item.notes,
      chapterId: item.chapter_id ?? null,
    })
    itemsByVolume.set(item.volume_id, list)
  }

  return {
    id: row.id,
    title: row.title,
    genre: row.genre,
    premise: row.premise,
    worldview: row.worldview,
    outline: row.outline ?? '',
    outlineVolumes: volumeRows.map((volume) => ({
      id: volume.id,
      title: volume.title,
      summary: volume.summary,
      items: itemsByVolume.get(volume.id) ?? [],
    })),
    characters: characterRows.map((item) => ({
      id: item.id,
      name: item.name,
      role: item.role,
      description: item.description,
    })),
    chapters: chapterRows.map(rowToChapter),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function listNovels(): Novel[] {
  const rows = db.prepare('SELECT * FROM novels ORDER BY updated_at DESC').all() as NovelRow[]
  return rows.map(rowToNovel)
}

export function getNovel(id: string): Novel | null {
  const row = db.prepare('SELECT * FROM novels WHERE id = ?').get(id) as NovelRow | undefined
  return row ? rowToNovel(row) : null
}

function insertNovel(novel: Novel, replaceExisting = false) {
  const run = db.transaction(() => {
    if (replaceExisting) {
      db.prepare('DELETE FROM outline_items WHERE novel_id = ?').run(novel.id)
      db.prepare('DELETE FROM outline_volumes WHERE novel_id = ?').run(novel.id)
      db.prepare('DELETE FROM characters WHERE novel_id = ?').run(novel.id)
      db.prepare('DELETE FROM chapters WHERE novel_id = ?').run(novel.id)
      db.prepare('DELETE FROM novels WHERE id = ?').run(novel.id)
    }
    db.prepare(
      'INSERT INTO novels (id, title, genre, premise, worldview, outline, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      novel.id,
      novel.title,
      novel.genre,
      novel.premise,
      novel.worldview,
      novel.outline,
      novel.createdAt,
      novel.updatedAt,
    )

    replaceOutlineVolumes(novel.id, novel.outlineVolumes)

    const insertCharacter = db.prepare(
      'INSERT INTO characters (novel_id, id, name, role, description, position) VALUES (?, ?, ?, ?, ?, ?)',
    )
    novel.characters.forEach((character, index) => {
      insertCharacter.run(novel.id, character.id, character.name, character.role, character.description, index)
    })

    const insertChapter = db.prepare(
      `INSERT INTO chapters (novel_id, id, title, content, goal, summary, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    novel.chapters.forEach((chapter, index) => {
      insertChapter.run(
        novel.id,
        chapter.id,
        chapter.title,
        chapter.content,
        chapter.goal,
        chapter.summary,
        index,
        chapter.createdAt,
        chapter.updatedAt,
      )
    })
  })
  run()
}

export function createNovel(input: { title: string; genre: string; premise: string }): Novel {
  const now = Date.now()
  const novel: Novel = {
    id: randomUUID(),
    title: input.title,
    genre: input.genre,
    premise: input.premise,
    worldview: '',
    outline: '',
    outlineVolumes: [],
    characters: [],
    chapters: [
      {
        id: randomUUID(),
        title: '第一章',
        content: '',
        goal: '',
        summary: '',
        createdAt: now,
        updatedAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  }
  insertNovel(novel)
  return novel
}

export function updateNovel(id: string, patch: NovelPatch): Novel | null {
  const existing = db.prepare('SELECT * FROM novels WHERE id = ?').get(id) as NovelRow | undefined
  if (!existing) return null
  const now = Date.now()
  const run = db.transaction(() => {
    db.prepare(
      'UPDATE novels SET title = ?, genre = ?, premise = ?, worldview = ?, outline = ?, updated_at = ? WHERE id = ?',
    ).run(
      patch.title ?? existing.title,
      patch.genre ?? existing.genre,
      patch.premise ?? existing.premise,
      patch.worldview ?? existing.worldview,
      patch.outline ?? existing.outline,
      now,
      id,
    )
    if (patch.outlineVolumes) {
      replaceOutlineVolumes(id, patch.outlineVolumes)
    }
    if (patch.characters) {
      db.prepare('DELETE FROM characters WHERE novel_id = ?').run(id)
      const insertCharacter = db.prepare(
        'INSERT INTO characters (novel_id, id, name, role, description, position) VALUES (?, ?, ?, ?, ?, ?)',
      )
      patch.characters.forEach((character, index) => {
        insertCharacter.run(id, character.id, character.name, character.role, character.description, index)
      })
    }
  })
  run()
  return getNovel(id)
}

export function deleteNovel(id: string): boolean {
  const result = db.prepare('DELETE FROM novels WHERE id = ?').run(id)
  return result.changes > 0
}

export function importNovels(novels: Novel[]): number {
  const run = db.transaction(() => {
    for (const novel of novels) insertNovel(novel, true)
  })
  run()
  return novels.length
}

export function addChapter(novelId: string, title: string): Chapter | null {
  const novel = db.prepare('SELECT id FROM novels WHERE id = ?').get(novelId)
  if (!novel) return null
  const nextPosition = (
    db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS position FROM chapters WHERE novel_id = ?').get(novelId) as {
      position: number
    }
  ).position
  const now = Date.now()
  const chapter: Chapter = {
    id: randomUUID(),
    title,
    content: '',
    goal: '',
    summary: '',
    createdAt: now,
    updatedAt: now,
  }
  db.prepare(
    `INSERT INTO chapters (novel_id, id, title, content, goal, summary, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(novelId, chapter.id, chapter.title, chapter.content, chapter.goal, chapter.summary, nextPosition, now, now)
  db.prepare('UPDATE novels SET updated_at = ? WHERE id = ?').run(now, novelId)
  return chapter
}

export function updateChapter(novelId: string, chapterId: string, patch: ChapterPatch): Chapter | null {
  const row = db
    .prepare('SELECT * FROM chapters WHERE novel_id = ? AND id = ?')
    .get(novelId, chapterId) as ChapterRow | undefined
  if (!row) return null
  const now = Date.now()
  const next: Chapter = {
    id: row.id,
    title: patch.title ?? row.title,
    content: patch.content ?? row.content,
    goal: patch.goal ?? row.goal,
    summary: patch.summary ?? row.summary,
    createdAt: row.created_at,
    updatedAt: now,
  }
  db.prepare(
    'UPDATE chapters SET title = ?, content = ?, goal = ?, summary = ?, updated_at = ? WHERE novel_id = ? AND id = ?',
  ).run(next.title, next.content, next.goal, next.summary, now, novelId, chapterId)
  db.prepare('UPDATE novels SET updated_at = ? WHERE id = ?').run(now, novelId)
  return next
}

export function deleteChapter(novelId: string, chapterId: string): 'ok' | 'not_found' | 'last_chapter' {
  const exists = db.prepare('SELECT 1 FROM chapters WHERE novel_id = ? AND id = ?').get(novelId, chapterId)
  if (!exists) return 'not_found'
  const count = (
    db.prepare('SELECT COUNT(*) AS count FROM chapters WHERE novel_id = ?').get(novelId) as { count: number }
  ).count
  if (count <= 1) return 'last_chapter'
  const run = db.transaction(() => {
    db.prepare('UPDATE outline_items SET chapter_id = NULL WHERE novel_id = ? AND chapter_id = ?').run(novelId, chapterId)
    db.prepare('DELETE FROM chapters WHERE novel_id = ? AND id = ?').run(novelId, chapterId)
    db.prepare('UPDATE novels SET updated_at = ? WHERE id = ?').run(Date.now(), novelId)
  })
  run()
  return 'ok'
}

export function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined
  return row?.value ?? null
}

export function setSetting(key: string, value: string) {
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value)
}

export function deleteSetting(key: string) {
  db.prepare('DELETE FROM app_settings WHERE key = ?').run(key)
}

export function seedIfNeeded() {
  if (getSetting('seeded')) return
  const count = (db.prepare('SELECT COUNT(*) AS count FROM novels').get() as { count: number }).count
  if (count === 0) {
    insertNovel(createSeedNovel())
  }
  setSetting('seeded', '1')
}

function createSeedNovel(): Novel {
  const now = Date.now()
  return {
    id: 'demo-mist-harbor',
    title: '雾港来信',
    genre: '悬疑 · 都市奇幻',
    premise: '海边小城常年被雾笼罩。邮差林昭在整理一封无法投递的旧信时，发现收信人是二十年前失踪的自己。',
    worldview:
      '雾港是一座终年被海雾笼罩的港口小城。城中流传着一个说法：雾起的清晨，寄不出去的信会自己找到该去的地方。港务局与旧邮局各自隐藏着关于二十年前一桩失踪案的秘密。',
    outline:
      '起：邮差林昭发现一封寄给自己的二十年前旧信，笔迹竟出自本人。\n承：循着线索走访码头旧书店老板沈雾，得知雾港每逢大雾都会浮现失落的时间信件。\n转：调查指向港务局封存的航运档案，二十年前的失踪案与林昭被抹去的记忆有关。\n合：林昭在最后一次大雾降临时选择投递出那封关键回信，揭开雾港循环的真相。',
    outlineVolumes: [
      {
        id: 'vol-1',
        title: '第一卷 雾中来信',
        summary: '围绕旧信展开调查，建立林昭与沈雾的联系，并抛出二十年前失踪案的第一个疑点。',
        items: [
          {
            id: 'item-1',
            title: '第一章 无法投递的信',
            summary: '林昭分拣信件时发现无邮戳旧信，收信人是自己且字迹吻合。',
            notes: '埋下伏笔：信封边缘残留咸腥雾水。',
            chapterId: 'chapter-1',
          },
          {
            id: 'item-2',
            title: '第二章 旧书店',
            summary: '林昭携带旧信前往码头旧书店试探沈雾，对方语焉不详但暗示信件与港务局有关。',
            notes: '引出下一个调查地点：旧港务档案室。',
            chapterId: 'chapter-2',
          },
        ],
      },
    ],
    characters: [
      { id: 'char-linzhao', name: '林昭', role: '主角', description: '雾港邮局的年轻邮差，沉默寡言，记性极好。' },
      { id: 'char-shen', name: '沈雾', role: '关键人物', description: '常在码头出现的旧书店老板，似乎知道所有信件的去处。' },
    ],
    chapters: [
      {
        id: 'chapter-1',
        title: '第一章 无法投递的信',
        content:
          '雾是在清晨六点漫上码头的。\n\n林昭照例把新到的信件按街区码好，直到那封没有邮戳的信从最底下滑了出来。信封已经泛黄，收信人一栏却工整地写着三个字：林昭收。\n\n他愣了很久——那是他自己的笔迹。',
        goal: '林昭在分拣信件时发现一封没有邮戳、收信人是自己的旧信，并确认字迹出自他本人。',
        summary: '林昭在分拣信件时发现一封泛黄旧信，收信人写着自己的名字，字迹也出自他本人。',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'chapter-2',
        title: '第二章 旧书店',
        content: '',
        goal: '林昭带着旧信去码头旧书店找沈雾，试探对方是否知道这封信的来历。',
        summary: '',
        createdAt: now,
        updatedAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  }
}
