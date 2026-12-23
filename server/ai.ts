import type { Response } from 'express'
import * as store from './db.ts'
import type {
  AiAction,
  AiConfigStatus,
  AiProvider,
  AiRequestContext,
  ChapterDigest,
  ChapterOutlineDigest,
  Character,
  OutlineVolume,
} from '../src/types/index.ts'

const AI_SETTINGS_KEY = 'ai_settings'
const MAX_CONTEXT_LENGTH = 3000
const MAX_OUTLINE_LENGTH = 4000
const VALID_ACTIONS = new Set<AiAction>(['continue', 'write', 'polish', 'expand', 'check', 'summary', 'custom'])

export const GEMINI_WEB_MODEL_LABEL = 'Gemini 网页版'

interface StoredAiConfig {
  provider: AiProvider
  baseUrl: string
  apiKey: string
  model: string
}

export interface ResolvedAiConfig extends StoredAiConfig {
  source: 'database' | 'env'
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export class AiProxyError extends Error {
  status: number
  code?: string

  constructor(status: number, message: string, code?: string) {
    super(message)
    this.name = 'AiProxyError'
    this.status = status
    this.code = code
  }
}

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new AiProxyError(400, '接口地址格式不正确，请填写完整的 http:// 或 https:// 地址')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AiProxyError(400, '接口地址必须以 http:// 或 https:// 开头')
  }
  return trimmed
}

function readStoredConfig(): StoredAiConfig | null {
  const raw = store.getSetting(AI_SETTINGS_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<StoredAiConfig>
    const provider: AiProvider = parsed.provider === 'gemini-web' ? 'gemini-web' : 'openai'
    if (provider === 'gemini-web') {
      return { provider, baseUrl: '', apiKey: '', model: '' }
    }
    const baseUrl = typeof parsed.baseUrl === 'string' ? parsed.baseUrl.trim().replace(/\/+$/, '') : ''
    const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : ''
    const model = typeof parsed.model === 'string' ? parsed.model.trim() : ''
    if (!baseUrl || !apiKey || !model) return null
    return { provider, baseUrl, apiKey, model }
  } catch {
    return null
  }
}

function readEnvConfig(): StoredAiConfig | null {
  const provider: AiProvider = process.env.AI_PROVIDER === 'gemini-web' ? 'gemini-web' : 'openai'
  if (provider === 'gemini-web') {
    return { provider, baseUrl: '', apiKey: '', model: '' }
  }
  const baseUrl = (process.env.AI_BASE_URL ?? process.env.VITE_AI_BASE_URL ?? '').trim().replace(/\/+$/, '')
  const apiKey = (process.env.AI_API_KEY ?? process.env.VITE_AI_API_KEY ?? '').trim()
  const model = (process.env.AI_MODEL ?? process.env.VITE_AI_MODEL ?? '').trim()
  if (!baseUrl || !apiKey || !model) return null
  return { provider, baseUrl, apiKey, model }
}

export function resolveAiConfig(): ResolvedAiConfig | null {
  const stored = readStoredConfig()
  if (stored) return { ...stored, source: 'database' }
  const env = readEnvConfig()
  if (env) return { ...env, source: 'env' }
  return null
}

export function getAiConfigStatus(): AiConfigStatus {
  const resolved = resolveAiConfig()
  if (!resolved) {
    return {
      configured: false,
      source: 'none',
      provider: 'openai',
      baseUrl: '',
      model: '',
      hasApiKey: false,
    }
  }
  if (resolved.provider === 'gemini-web') {
    return {
      configured: true,
      source: resolved.source,
      provider: 'gemini-web',
      baseUrl: 'https://gemini.google.com',
      model: GEMINI_WEB_MODEL_LABEL,
      hasApiKey: false,
    }
  }
  return {
    configured: true,
    source: resolved.source,
    provider: 'openai',
    baseUrl: resolved.baseUrl,
    model: resolved.model,
    hasApiKey: true,
  }
}

export function saveAiConfig(body: unknown): AiConfigStatus {
  const raw = (body ?? {}) as Record<string, unknown>
  const provider: AiProvider = raw.provider === 'gemini-web' ? 'gemini-web' : 'openai'

  if (provider === 'gemini-web') {
    const next: StoredAiConfig = { provider, baseUrl: '', apiKey: '', model: '' }
    store.setSetting(AI_SETTINGS_KEY, JSON.stringify(next))
    return getAiConfigStatus()
  }

  if (typeof raw.baseUrl !== 'string' || !raw.baseUrl.trim()) {
    throw new AiProxyError(400, '接口地址 Base URL 不能为空')
  }
  if (typeof raw.model !== 'string' || !raw.model.trim()) {
    throw new AiProxyError(400, '模型名称不能为空')
  }
  const baseUrl = normalizeBaseUrl(raw.baseUrl)
  const model = raw.model.trim()
  const incomingKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : ''

  let apiKey = incomingKey
  if (!apiKey) {
    const existing = readStoredConfig()
    if (existing && existing.provider === 'openai' && existing.baseUrl === baseUrl) {
      apiKey = existing.apiKey
    } else if (existing && existing.provider === 'openai' && existing.baseUrl !== baseUrl) {
      throw new AiProxyError(400, '更换接口地址后请重新填写 API Key')
    } else {
      throw new AiProxyError(400, 'API Key 不能为空')
    }
  }

  const next: StoredAiConfig = { provider: 'openai', baseUrl, apiKey, model }
  store.setSetting(AI_SETTINGS_KEY, JSON.stringify(next))
  return getAiConfigStatus()
}

export function clearAiConfig(): AiConfigStatus {
  store.deleteSetting(AI_SETTINGS_KEY)
  return getAiConfigStatus()
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function parseCharacters(value: unknown): Character[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      id: asString(item.id),
      name: asString(item.name),
      role: asString(item.role),
      description: asString(item.description),
    }))
}

function parseSummaries(value: unknown): ChapterDigest[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      title: asString(item.title),
      summary: asString(item.summary),
    }))
    .filter((item) => item.summary.trim())
}

function parseOutlineDigest(value: unknown): ChapterOutlineDigest | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  return {
    volumeTitle: asString(raw.volumeTitle),
    title: asString(raw.title),
    summary: asString(raw.summary),
    notes: asString(raw.notes),
  }
}

function parseOutlineVolumes(value: unknown): OutlineVolume[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((volume) => ({
      id: asString(volume.id),
      title: asString(volume.title),
      summary: asString(volume.summary),
      items: Array.isArray(volume.items)
        ? volume.items
            .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
            .map((item) => ({
              id: asString(item.id),
              title: asString(item.title),
              summary: asString(item.summary),
              notes: asString(item.notes),
              chapterId: typeof item.chapterId === 'string' ? item.chapterId : null,
            }))
        : [],
    }))
}

export function parseAiRequestContext(body: unknown): AiRequestContext {
  if (!body || typeof body !== 'object') {
    throw new AiProxyError(400, '请求体必须是对象')
  }
  const raw = body as Record<string, unknown>
  const action = raw.action as AiAction
  if (!VALID_ACTIONS.has(action)) {
    throw new AiProxyError(400, '不支持的 AI 操作类型')
  }
  if (!raw.novel || typeof raw.novel !== 'object') {
    throw new AiProxyError(400, '缺少作品上下文 novel')
  }
  const novel = raw.novel as Record<string, unknown>
  return {
    action,
    instruction: asString(raw.instruction),
    novel: {
      title: asString(novel.title),
      genre: asString(novel.genre),
      premise: asString(novel.premise),
      worldview: asString(novel.worldview),
      outline: asString(novel.outline),
      outlineVolumes: parseOutlineVolumes(novel.outlineVolumes),
      characters: parseCharacters(novel.characters),
    },
    chapterTitle: asString(raw.chapterTitle),
    chapterGoal: asString(raw.chapterGoal),
    chapterOutline: parseOutlineDigest(raw.chapterOutline),
    previousSummaries: parseSummaries(raw.previousSummaries),
    content: asString(raw.content),
    selection: asString(raw.selection),
  }
}

function trimTail(text: string, maxLength: number): string {
  return text.length > maxLength ? text.slice(-maxLength) : text
}

/** 将分卷 / 章纲结构格式化为提示词中的「作品架构」文本 */
function formatOutlineVolumes(volumes: OutlineVolume[]): string {
  const lines: string[] = []
  for (const volume of volumes) {
    const volumeTitle = volume.title.trim() || '未命名分卷'
    const volumeSummary = volume.summary.trim()
    if (!volumeSummary && volume.items.length === 0) continue
    lines.push(volumeSummary ? `${volumeTitle}（${volumeSummary}）` : volumeTitle)
    volume.items.forEach((item, index) => {
      const title = item.title.trim() || `第 ${index + 1} 章`
      const details = [item.summary.trim(), item.notes.trim() ? `备注：${item.notes.trim()}` : '']
        .filter(Boolean)
        .join('；')
      lines.push(`  ${index + 1}. ${title}${details ? `：${details}` : ''}`)
    })
  }
  if (!lines.length) return ''
  const text = lines.join('\n')
  return text.length > MAX_OUTLINE_LENGTH ? `${text.slice(0, MAX_OUTLINE_LENGTH)}…` : text
}

export function buildMessages(ctx: AiRequestContext): ChatMessage[] {
  const { novel, chapterTitle, chapterGoal, chapterOutline, previousSummaries, content, selection, action, instruction } =
    ctx
  const characterLines = novel.characters
    .map((item) => `- ${item.name}${item.role ? `（${item.role}）` : ''}：${item.description}`)
    .join('\n')
  const outlineVolumeText = formatOutlineVolumes(novel.outlineVolumes)

  const system = [
    '你是一位经验丰富的中文小说写作助手，擅长根据已有上下文进行自然、连贯、有画面感的续写与润色。',
    '要求：严格遵循作品的分卷与章纲架构，保持人物性格、世界观、大纲走向和叙事视角一致；语言凝练，避免空洞套话；只输出任务要求的文本，不要解释。',
    novel.genre ? `作品类型：${novel.genre}` : '',
    novel.premise ? `作品简介：${novel.premise}` : '',
    novel.worldview ? `世界观设定：${novel.worldview}` : '',
    novel.outline.trim() ? `作品总纲：\n${novel.outline.trim()}` : '',
    outlineVolumeText ? `作品分卷与章纲：\n${outlineVolumeText}` : '',
    characterLines ? `主要角色：\n${characterLines}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')

  const parts: string[] = [`作品：《${novel.title}》`, `当前章节：${chapterTitle}`]
  const previousText = previousSummaries
    .map((item, index) => `${index + 1}. ${item.title}：${item.summary}`)
    .join('\n')
  if (previousText) parts.push(`前情提要：\n${previousText}`)
  if (chapterOutline) {
    const outlineLines = [
      chapterOutline.volumeTitle ? `所属分卷：${chapterOutline.volumeTitle}` : '',
      chapterOutline.title ? `章纲标题：${chapterOutline.title}` : '',
      chapterOutline.summary ? `剧情梗概：${chapterOutline.summary}` : '',
      chapterOutline.notes ? `伏笔 / 备注：${chapterOutline.notes}` : '',
    ].filter(Boolean)
    if (outlineLines.length) parts.push(`本章大纲：\n${outlineLines.join('\n')}`)
  }
  if (chapterGoal) parts.push(`本章目标：${chapterGoal}`)
  const contextText = trimTail(content, MAX_CONTEXT_LENGTH)
  if (contextText) parts.push(`已有正文（末尾部分）：\n${contextText}`)
  if (selection) parts.push(`选中片段：\n${selection}`)

  let task = ''
  switch (action) {
    case 'continue':
      task = '请从已有正文末尾自然续写大约 200~400 字。'
      break
    case 'write':
      task = '请依据本章目标与前情提要撰写本章完整正文，约 800~1500 字，场景、动作与对话具体，不要重复前文内容。'
      break
    case 'polish':
      task = `请润色${selection ? '选中的片段' : '最近一段正文'}，提升文字质感与节奏，不改变原意和情节，直接输出处理后的文本。`
      break
    case 'expand':
      task = `请将${selection ? '选中的片段' : '最近一段正文'}扩写得更具体，补充环境、动作或心理描写，保持风格一致，直接输出扩写后的文本。`
      break
    case 'check':
      task =
        '请检查当前章节正文与作品简介、世界观、总纲、章纲、角色设定、前情提要之间是否存在矛盾、人设偏移或逻辑漏洞，以条目清单列出问题与修改建议，不要重写正文。'
      break
    case 'summary':
      task = '请为当前章节撰写一段 80 字以内的摘要，概括主要事件、人物变化与留下的悬念，只输出摘要文本。'
      break
    case 'custom':
      task = instruction.trim() || '请根据上下文继续完善这一章。'
      break
  }
  if (instruction.trim() && action !== 'custom') {
    task += `\n补充要求：${instruction.trim()}`
  }
  parts.push(`任务：${task}`)

  return [
    { role: 'system', content: system },
    { role: 'user', content: parts.join('\n\n') },
  ]
}

function extractUpstreamError(status: number, rawBody: string): string {
  const trimmed = rawBody.trim()
  if (trimmed) {
    try {
      const json = JSON.parse(trimmed) as { error?: { message?: string } | string; message?: string }
      const detail =
        typeof json.error === 'string'
          ? json.error
          : typeof json.error?.message === 'string'
            ? json.error.message
            : typeof json.message === 'string'
              ? json.message
              : ''
      if (detail) return `模型服务返回 ${status}：${detail.slice(0, 240)}`
    } catch {
      return `模型服务返回 ${status}：${trimmed.slice(0, 240)}`
    }
  }
  return `模型服务返回 ${status}`
}

function writeSseEvent(res: Response, payload: Record<string, string>) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`)
}

export async function proxyStreamAi(ctx: AiRequestContext, res: Response): Promise<void> {
  const config = resolveAiConfig()
  if (!config) {
    throw new AiProxyError(
      503,
      '尚未配置 AI 模型，请先在「AI 模型设置」中填写接口地址、API Key 和模型名称。',
      'AI_NOT_CONFIGURED',
    )
  }

  const controller = new AbortController()
  const onClose = () => {
    if (!res.writableEnded) controller.abort()
  }
  res.on('close', onClose)

  let upstream: globalThis.Response
  try {
    upstream = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: buildMessages(ctx),
        stream: true,
        temperature: 0.9,
      }),
      signal: controller.signal,
    })
  } catch (error) {
    res.off('close', onClose)
    if (error instanceof DOMException && error.name === 'AbortError') return
    const message = error instanceof Error ? error.message : '连接模型服务失败'
    throw new AiProxyError(502, `无法连接模型服务（${config.baseUrl}）：${message}`)
  }

  if (!upstream.ok) {
    res.off('close', onClose)
    const detail = await upstream.text().catch(() => '')
    const mappedStatus = [400, 401, 403, 404, 429].includes(upstream.status) ? upstream.status : 502
    throw new AiProxyError(mappedStatus, extractUpstreamError(upstream.status, detail))
  }

  res.status(200)
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders()

  const contentType = upstream.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    try {
      const json = (await upstream.json()) as {
        choices?: { message?: { content?: string } }[]
        error?: { message?: string }
      }
      if (json.error?.message) {
        writeSseEvent(res, { error: json.error.message })
      } else {
        const piece = json.choices?.[0]?.message?.content
        if (piece) writeSseEvent(res, { content: piece })
      }
      res.write('data: [DONE]\n\n')
    } catch (error) {
      writeSseEvent(res, { error: error instanceof Error ? error.message : '解析模型响应失败' })
    } finally {
      res.off('close', onClose)
      res.end()
    }
    return
  }

  if (!upstream.body) {
    writeSseEvent(res, { error: '模型服务没有返回可读流' })
    res.off('close', onClose)
    res.end()
    return
  }

  const reader = upstream.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const raw of lines) {
        const line = raw.trim()
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (!data || data === '[DONE]') continue
        try {
          const json = JSON.parse(data) as {
            choices?: { delta?: { content?: string } }[]
            error?: { message?: string } | string
          }
          if (json.error) {
            const message = typeof json.error === 'string' ? json.error : json.error.message || '模型返回异常'
            writeSseEvent(res, { error: message })
            continue
          }
          const piece = json.choices?.[0]?.delta?.content
          if (piece) writeSseEvent(res, { content: piece })
        } catch {
          // 忽略无法解析的注释行或心跳块
        }
      }
    }
    if (!res.writableEnded) {
      res.write('data: [DONE]\n\n')
      res.end()
    }
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError') && !res.writableEnded) {
      writeSseEvent(res, { error: error instanceof Error ? error.message : '读取模型输出失败' })
      res.end()
    }
  } finally {
    res.off('close', onClose)
    reader.releaseLock()
  }
}
