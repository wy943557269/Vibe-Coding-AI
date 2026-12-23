import express from 'express'
import type { NextFunction, Request, Response } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import * as ai from './ai.ts'
import { proxyGeminiWebStream } from './gemini-web.ts'
import * as store from './db.ts'
import type { Character, Novel, OutlineItem, OutlineVolume } from '../src/types/index.ts'
import { formatTags, parseTags } from '../src/utils/tags.ts'

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const port = Number(process.env.PORT ?? 3001)

const app = express()
app.use(express.json({ limit: '10mb' }))

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new HttpError(400, `${field} 必须是字符串`)
  return value
}

function parseCharacters(value: unknown): Character[] {
  if (!Array.isArray(value)) throw new HttpError(400, 'characters 必须是数组')
  return value.map((item, index) => {
    if (!item || typeof item !== 'object') throw new HttpError(400, `characters[${index}] 格式不正确`)
    const raw = item as Partial<Character>
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : randomUUID(),
      name: typeof raw.name === 'string' ? raw.name : '',
      role: typeof raw.role === 'string' ? raw.role : '',
      description: typeof raw.description === 'string' ? raw.description : '',
    }
  })
}

function parseOutlineItems(value: unknown, volumeIndex: number): OutlineItem[] {
  if (!Array.isArray(value)) throw new HttpError(400, `outlineVolumes[${volumeIndex}].items 必须是数组`)
  return value.map((item, itemIndex) => {
    if (!item || typeof item !== 'object') {
      throw new HttpError(400, `outlineVolumes[${volumeIndex}].items[${itemIndex}] 格式不正确`)
    }
    const raw = item as Partial<OutlineItem>
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : randomUUID(),
      title: typeof raw.title === 'string' ? raw.title : '',
      summary: typeof raw.summary === 'string' ? raw.summary : '',
      notes: typeof raw.notes === 'string' ? raw.notes : '',
      chapterId: typeof raw.chapterId === 'string' && raw.chapterId ? raw.chapterId : null,
    }
  })
}

function parseOutlineVolumes(value: unknown): OutlineVolume[] {
  if (!Array.isArray(value)) throw new HttpError(400, 'outlineVolumes 必须是数组')
  return value.map((item, index) => {
    if (!item || typeof item !== 'object') throw new HttpError(400, `outlineVolumes[${index}] 格式不正确`)
    const raw = item as Partial<OutlineVolume>
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : randomUUID(),
      title: typeof raw.title === 'string' ? raw.title : '',
      summary: typeof raw.summary === 'string' ? raw.summary : '',
      items: Array.isArray(raw.items) ? parseOutlineItems(raw.items, index) : [],
    }
  })
}

function normalizeImportedNovel(value: unknown, index: number): Novel {
  if (!value || typeof value !== 'object') throw new HttpError(400, `novels[${index}] 格式不正确`)
  const raw = value as Partial<Novel>
  if (typeof raw.id !== 'string' || typeof raw.title !== 'string') {
    throw new HttpError(400, `novels[${index}] 缺少 id 或 title`)
  }
  const now = Date.now()
  const rawChapters = Array.isArray(raw.chapters) ? raw.chapters : []
  const chapters = rawChapters.map((chapter) => ({
    id: typeof chapter?.id === 'string' && chapter.id ? chapter.id : randomUUID(),
    title: typeof chapter?.title === 'string' ? chapter.title : '',
    content: typeof chapter?.content === 'string' ? chapter.content : '',
    goal: typeof chapter?.goal === 'string' ? chapter.goal : '',
    summary: typeof chapter?.summary === 'string' ? chapter.summary : '',
    createdAt: typeof chapter?.createdAt === 'number' ? chapter.createdAt : now,
    updatedAt: typeof chapter?.updatedAt === 'number' ? chapter.updatedAt : now,
  }))
  if (chapters.length === 0) {
    chapters.push({ id: randomUUID(), title: '第一章', content: '', goal: '', summary: '', createdAt: now, updatedAt: now })
  }
  return {
    id: raw.id,
    title: raw.title,
    genre: typeof raw.genre === 'string' ? formatTags(parseTags(raw.genre)) : '',
    premise: typeof raw.premise === 'string' ? raw.premise : '',
    worldview: typeof raw.worldview === 'string' ? raw.worldview : '',
    outline: typeof raw.outline === 'string' ? raw.outline : '',
    outlineVolumes: Array.isArray(raw.outlineVolumes) ? parseOutlineVolumes(raw.outlineVolumes) : [],
    characters: Array.isArray(raw.characters) ? parseCharacters(raw.characters) : [],
    chapters,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
  }
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

// ---------- 作品 ----------

app.get('/api/novels', (_req, res) => {
  res.json(store.listNovels())
})

app.post('/api/novels', (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const title = optionalString(body.title, 'title')?.trim()
  if (!title) throw new HttpError(400, '作品名称不能为空')
  const novel = store.createNovel({
    title,
    genre: formatTags(parseTags(optionalString(body.genre, 'genre') ?? '')),
    premise: (optionalString(body.premise, 'premise') ?? '').trim(),
  })
  res.status(201).json(novel)
})

app.post('/api/novels/import', (req, res) => {
  const payload: unknown = req.body
  if (!Array.isArray(payload) || payload.length === 0) {
    throw new HttpError(400, '导入内容必须是非空的作品数组')
  }
  const novels = payload.map((item, index) => normalizeImportedNovel(item, index))
  res.json({ imported: store.importNovels(novels) })
})

app.get('/api/novels/:id', (req, res) => {
  const novel = store.getNovel(req.params.id)
  if (!novel) throw new HttpError(404, '作品不存在')
  res.json(novel)
})

app.patch('/api/novels/:id', (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const patch: store.NovelPatch = {}
  const title = optionalString(body.title, 'title')
  if (title !== undefined) {
    if (!title.trim()) throw new HttpError(400, '作品名称不能为空')
    patch.title = title.trim()
  }
  const genre = optionalString(body.genre, 'genre')
  if (genre !== undefined) patch.genre = formatTags(parseTags(genre))
  const premise = optionalString(body.premise, 'premise')
  if (premise !== undefined) patch.premise = premise.trim()
  const worldview = optionalString(body.worldview, 'worldview')
  if (worldview !== undefined) patch.worldview = worldview.trim()
  const outline = optionalString(body.outline, 'outline')
  if (outline !== undefined) patch.outline = outline.trim()
  if (body.outlineVolumes !== undefined) patch.outlineVolumes = parseOutlineVolumes(body.outlineVolumes)
  if (body.characters !== undefined) patch.characters = parseCharacters(body.characters)
  const novel = store.updateNovel(req.params.id, patch)
  if (!novel) throw new HttpError(404, '作品不存在')
  res.json(novel)
})

app.delete('/api/novels/:id', (req, res) => {
  if (!store.deleteNovel(req.params.id)) throw new HttpError(404, '作品不存在')
  res.status(204).end()
})

// ---------- 章节 ----------

app.post('/api/novels/:id/chapters', (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const title = optionalString(body.title, 'title')?.trim() || '未命名章节'
  const chapter = store.addChapter(req.params.id, title)
  if (!chapter) throw new HttpError(404, '作品不存在')
  res.status(201).json(chapter)
})

app.patch('/api/novels/:id/chapters/:chapterId', (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const patch: store.ChapterPatch = {}
  const title = optionalString(body.title, 'title')
  if (title !== undefined) patch.title = title
  const content = optionalString(body.content, 'content')
  if (content !== undefined) patch.content = content
  const goal = optionalString(body.goal, 'goal')
  if (goal !== undefined) patch.goal = goal
  const summary = optionalString(body.summary, 'summary')
  if (summary !== undefined) patch.summary = summary
  const chapter = store.updateChapter(req.params.id, req.params.chapterId, patch)
  if (!chapter) throw new HttpError(404, '章节不存在')
  res.json(chapter)
})

app.delete('/api/novels/:id/chapters/:chapterId', (req, res) => {
  const result = store.deleteChapter(req.params.id, req.params.chapterId)
  if (result === 'not_found') throw new HttpError(404, '章节不存在')
  if (result === 'last_chapter') throw new HttpError(400, '至少保留一个章节')
  res.status(204).end()
})

// ---------- AI 模型配置与代理 ----------

app.get('/api/settings/ai', (_req, res) => {
  res.json(ai.getAiConfigStatus())
})

app.put('/api/settings/ai', (req, res) => {
  res.json(ai.saveAiConfig(req.body))
})

app.delete('/api/settings/ai', (_req, res) => {
  res.json(ai.clearAiConfig())
})

app.post('/api/ai/stream', async (req, res, next) => {
  try {
    const ctx = ai.parseAiRequestContext(req.body)
    const config = ai.resolveAiConfig()
    if (!config) {
      throw new ai.AiProxyError(
        503,
        '尚未配置 AI 模型，请先在「AI 模型设置」中选择生成方式。',
        'AI_NOT_CONFIGURED',
      )
    }
    if (config.provider === 'gemini-web') {
      await proxyGeminiWebStream(ctx, res)
    } else {
      await ai.proxyStreamAi(ctx, res)
    }
  } catch (error) {
    next(error)
  }
})

app.use('/api', (_req, res) => {
  res.status(404).json({ error: '接口不存在' })
})

// 生产模式下由同一服务托管构建产物
const distDir = path.resolve(currentDir, '../dist')
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir))
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api')) {
      res.sendFile(path.join(distDir, 'index.html'))
      return
    }
    next()
  })
}

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message })
    return
  }
  if (error instanceof ai.AiProxyError) {
    res.status(error.status).json({
      error: error.message,
      ...(error.code ? { code: error.code } : {}),
    })
    return
  }
  const status =
    typeof (error as { status?: unknown })?.status === 'number' ? (error as { status: number }).status : 500
  const message = error instanceof Error ? error.message : '服务器内部错误'
  console.error(error)
  res.status(status).json({ error: message })
})

store.seedIfNeeded()

app.listen(port, () => {
  console.log(`API server ready: http://localhost:${port}`)
})
