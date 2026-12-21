import type { AiRequestContext } from '../types'

export interface AiConfig {
  baseUrl: string
  apiKey: string
  model: string
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

const MAX_CONTEXT_LENGTH = 3000
const MOCK_CHUNK_SIZE = 3
const MOCK_CHUNK_DELAY = 28

export function getEnvAiConfig(): AiConfig | null {
  return normalizeConfig(
    import.meta.env.VITE_AI_BASE_URL,
    import.meta.env.VITE_AI_API_KEY,
    import.meta.env.VITE_AI_MODEL,
  )
}

function normalizeConfig(baseUrl?: string, apiKey?: string, model?: string): AiConfig | null {
  const base = baseUrl?.trim()
  const key = apiKey?.trim()
  const name = model?.trim()
  if (!base || !key || !name) return null
  return { baseUrl: base.replace(/\/+$/, ''), apiKey: key, model: name }
}

export function buildMessages(ctx: AiRequestContext): ChatMessage[] {
  const { novel, chapterTitle, chapterGoal, chapterOutline, previousSummaries, content, selection, action, instruction } =
    ctx
  const characterLines = novel.characters
    .map((item) => `- ${item.name}${item.role ? `（${item.role}）` : ''}：${item.description}`)
    .join('\n')

  const system = [
    '你是一位经验丰富的中文小说写作助手，擅长根据已有上下文进行自然、连贯、有画面感的续写与润色。',
    '要求：保持人物性格、世界观、大纲走向和叙事视角一致；语言凝练，避免空洞套话；只输出任务要求的文本，不要解释。',
    novel.genre ? `作品类型：${novel.genre}` : '',
    novel.premise ? `作品简介：${novel.premise}` : '',
    novel.worldview ? `世界观设定：${novel.worldview}` : '',
    novel.outline.trim() ? `作品总纲：\n${novel.outline.trim()}` : '',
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

export interface StreamAiOptions {
  signal?: AbortSignal
  /** 不传则回退到 VITE_AI_* 环境变量；传 null 或未配置时使用本地模拟生成 */
  config?: AiConfig | null
}

/**
 * 统一的 AI 流式生成入口：
 * 优先使用传入的模型配置（界面中保存于数据库的配置），其次读取环境变量；
 * 都没有时回退到本地模拟生成，方便在没有后端和密钥时体验完整交互。
 */
export async function* streamAi(ctx: AiRequestContext, options: StreamAiOptions = {}): AsyncGenerator<string> {
  const config = options.config !== undefined ? options.config : getEnvAiConfig()
  if (!config) {
    yield* streamMock(ctx, options.signal)
    return
  }
  yield* streamOpenAICompatible(config, buildMessages(ctx), options.signal)
}

async function* streamOpenAICompatible(
  config: AiConfig,
  messages: ChatMessage[],
  signal?: AbortSignal,
): AsyncGenerator<string> {
  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({ model: config.model, messages, stream: true, temperature: 0.9 }),
    signal,
  })

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`模型服务返回 ${response.status}${detail ? `：${detail.slice(0, 200)}` : ''}`)
  }
  if (!response.body) {
    throw new Error('模型服务没有返回可读流')
  }

  const reader = response.body.getReader()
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
          const json = JSON.parse(data) as { choices?: { delta?: { content?: string } }[] }
          const piece = json.choices?.[0]?.delta?.content
          if (piece) yield piece
        } catch {
          // 忽略无法解析的行，部分兼容服务会夹杂注释或空块
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
}

async function* streamMock(ctx: AiRequestContext, signal?: AbortSignal): AsyncGenerator<string> {
  const text = mockGenerate(ctx)
  for (let index = 0; index < text.length; index += MOCK_CHUNK_SIZE) {
    if (signal?.aborted) throw new DOMException('生成已取消', 'AbortError')
    await sleep(MOCK_CHUNK_DELAY)
    yield text.slice(index, index + MOCK_CHUNK_SIZE)
  }
}

function mockGenerate(ctx: AiRequestContext): string {
  const { novel, content, selection, action, instruction, chapterGoal, chapterOutline, previousSummaries } = ctx
  const protagonist = novel.characters[0]?.name || '他'
  const source = (selection.trim() || lastParagraph(content)).trim()

  if (action === 'summary') {
    const plain = content.replace(/\s+/g, '')
    if (!plain) return '本章尚未有正文，暂时无法生成摘要。'
    return plain.length > 72 ? `${plain.slice(0, 72)}……` : plain
  }

  if (action === 'check') {
    if (!content.trim()) return '本章还没有正文，先写一些内容后再做设定检查。'
    const names = novel.characters.map((item) => item.name).filter(Boolean)
    return [
      '（本地示例结果：配置真实模型后，会结合作品设定、角色与前情逐条检查正文。）',
      `1. 人物一致性：${names.length ? `${names.join('、')} 的言行未发现明显偏离既有设定。` : '尚未设置角色，建议先在作品设定中补充主要角色。'}`,
      `2. 情节衔接：${previousSummaries.length ? '与前情提要衔接自然，未发现明显时间线冲突。' : '暂无前情提要可供比对，建议为前序章节生成摘要。'}`,
      chapterGoal.trim()
        ? '3. 章节目标：正文已围绕本章目标展开，可再强化目标中的关键事件。'
        : '3. 章节目标：本章目标为空，建议补充后再检查剧情推进是否到位。',
      novel.outline.trim() || chapterOutline
        ? `4. 大纲对照：已参考${[novel.outline.trim() ? '作品总纲' : '', chapterOutline ? '本章章纲' : ''].filter(Boolean).join('与')}，主线走向一致。`
        : '4. 大纲对照：暂未填写总纲或关联章纲，可在「大纲」页面完善整体规划。',
      '5. 修改建议：留意人物对话动机与伏笔回收，关键转折处适当放慢节奏。',
    ].join('\n')
  }

  if (action === 'write') {
    return [
      `雾还没散，${protagonist}已经站在了约定的地方。远处的钟声一下一下敲过来，像落在心口上。`,
      `“你比约定的时间早到了半刻。”身后传来一个声音。${protagonist}没有回头，只把手里的东西攥得更紧了些。`,
      '两人隔着几步远站定，谁都没有先开口。最后还是对方轻轻叹了口气：“有些事，知道了就回不了头。”',
      `风从巷口灌进来，卷起地上的落叶。${protagonist}终于转过身，目光平静：“我本来就没打算回头。”`,
    ].join('\n\n')
  }

  if (action === 'polish') {
    if (!source) return '当前没有可润色的正文，请先写一些内容，或选中需要润色的片段。'
    return source
      .replace(/\s+/g, '')
      .replace(/然后/g, '随后')
      .replace(/突然/g, '猝然')
      .replace(/看着/g, '望着')
  }

  if (action === 'expand') {
    if (!source) return '当前没有可扩写的正文，请先写一些内容，或选中需要扩写的片段。'
    return `${source}\n\n风从窗缝里钻进来，带着一丝凉意。${protagonist}顿了顿，把未尽的话咽了回去，只是将指节抵在桌沿，压得发白。`
  }

  if (action === 'custom') {
    const requirement = instruction.trim()
    return [
      `${protagonist}抬起头，视线越过半开的门，落在廊下那道模糊的身影上。`,
      requirement ? `（本地示例生成，已参考你的要求：${requirement}）` : '',
      '“你来得比我预想的要早。”话出口时，连他自己都听出了一丝不易察觉的停顿。',
    ]
      .filter(Boolean)
      .join('')
  }

  const tail = lastSentence(content)
  const bridge = tail ? `${protagonist}的心思还停在方才那句“${tail.replace(/[”"]+$/u, '')}”上。` : ''
  return [
    `夜色沉了下来，远处零星的灯火被雾气晕开，像一页被水洇湿的旧稿。${protagonist}没有立刻开口，只是把掌心贴在冰凉的窗沿上。`,
    `${bridge}窗外传来极轻的脚步声，一下，又一下，停在门外的阴影里。`,
    `“既然来了，就进来吧。”${protagonist}转过身，声音平静得像是早就准备好了这一刻。门轴缓缓转动，带起一阵细小的风，吹动了案头那张写了一半的纸。`,
  ].join('\n\n')
}

function trimTail(text: string, maxLength: number): string {
  return text.length > maxLength ? text.slice(-maxLength) : text
}

function lastParagraph(content: string): string {
  const paragraphs = content
    .trim()
    .split(/\n+/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
  return paragraphs[paragraphs.length - 1] ?? ''
}

function lastSentence(content: string): string {
  const trimmed = content.trim()
  if (!trimmed) return ''
  const sentences = trimmed
    .split(/(?<=[。！？!?…])/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
  const tail = sentences[sentences.length - 1] ?? trimmed
  return tail.length > 48 ? tail.slice(-48) : tail
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
