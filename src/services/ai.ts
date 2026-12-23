import type { AiRequestContext } from '../types'

export class AiNotConfiguredError extends Error {
  constructor(message = '尚未配置 AI 模型，请先在「AI 模型设置」中选择生成方式。') {
    super(message)
    this.name = 'AiNotConfiguredError'
  }
}

export interface StreamAiOptions {
  signal?: AbortSignal
  /** 接收服务端推送的生成进度（如 Gemini 网页版正在打开/登录/生成） */
  onStatus?: (text: string) => void
}

/**
 * 统一的 AI 流式生成入口：通过后端 /api/ai/stream 代理调用真实模型
 * （OpenAI 兼容接口或自动打开已登录的 Gemini 网页版）。
 * 未配置模型时直接抛出 AiNotConfiguredError，不再回退到本地死数据模拟。
 */
export async function* streamAi(ctx: AiRequestContext, options: StreamAiOptions = {}): AsyncGenerator<string> {
  let response: Response
  try {
    response = await fetch('/api/ai/stream', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(ctx),
      signal: options.signal,
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new Error('无法连接后端服务，请确认 API 服务已启动（npm run dev:api）')
  }

  if (!response.ok) {
    let message = `模型请求失败（${response.status}）`
    let code: string | undefined
    try {
      const data = (await response.json()) as { error?: string; code?: string }
      if (data.error) message = data.error
      if (data.code) code = data.code
    } catch {
      // 非 JSON 错误响应时保留默认提示
    }
    if (code === 'AI_NOT_CONFIGURED' || response.status === 503) {
      throw new AiNotConfiguredError(message)
    }
    throw new Error(message)
  }

  if (!response.body) {
    throw new Error('后端未返回可读流')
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
        let payload: { content?: string; status?: string; error?: string }
        try {
          payload = JSON.parse(data) as { content?: string; status?: string; error?: string }
        } catch {
          continue
        }
        if (payload.error) {
          throw new Error(payload.error)
        }
        if (payload.status && options.onStatus) {
          options.onStatus(payload.status)
        }
        if (payload.content) {
          yield payload.content
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
}
