import type {
  AiConfigStatus,
  Chapter,
  Character,
  Novel,
  OutlineVolume,
  SaveAiSettingsInput,
} from '../types'

export class ApiError extends Error {
  status: number
  code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    })
  } catch {
    throw new ApiError('无法连接后端服务，请确认 API 服务已启动（npm run dev:api）', 0)
  }
  if (!response.ok) {
    let message = `请求失败（${response.status}）`
    let code: string | undefined
    try {
      const data = (await response.json()) as { error?: string; code?: string }
      if (data.error) message = data.error
      if (data.code) code = data.code
    } catch {
      // 响应不是 JSON 时使用默认提示
    }
    throw new ApiError(message, response.status, code)
  }
  if (response.status === 204) {
    return undefined as T
  }
  return (await response.json()) as T
}

export interface NovelCreateInput {
  title: string
  genre: string
  premise: string
}

export interface NovelPatchInput {
  title?: string
  genre?: string
  premise?: string
  worldview?: string
  outline?: string
  outlineVolumes?: OutlineVolume[]
  characters?: Character[]
}

export interface ChapterPatchInput {
  title?: string
  content?: string
  goal?: string
  summary?: string
}

function encode(value: string): string {
  return encodeURIComponent(value)
}

export const api = {
  listNovels: () => request<Novel[]>('/novels'),

  createNovel: (input: NovelCreateInput) =>
    request<Novel>('/novels', { method: 'POST', body: JSON.stringify(input) }),

  updateNovel: (id: string, patch: NovelPatchInput) =>
    request<Novel>(`/novels/${encode(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  deleteNovel: (id: string) => request<void>(`/novels/${encode(id)}`, { method: 'DELETE' }),

  importNovels: (novels: Novel[]) =>
    request<{ imported: number }>('/novels/import', { method: 'POST', body: JSON.stringify(novels) }),

  createChapter: (novelId: string, input: { title: string }) =>
    request<Chapter>(`/novels/${encode(novelId)}/chapters`, { method: 'POST', body: JSON.stringify(input) }),

  updateChapter: (novelId: string, chapterId: string, patch: ChapterPatchInput) =>
    request<Chapter>(`/novels/${encode(novelId)}/chapters/${encode(chapterId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteChapter: (novelId: string, chapterId: string) =>
    request<void>(`/novels/${encode(novelId)}/chapters/${encode(chapterId)}`, { method: 'DELETE' }),

  getAiSettings: () => request<AiConfigStatus>('/settings/ai'),

  saveAiSettings: (settings: SaveAiSettingsInput) =>
    request<AiConfigStatus>('/settings/ai', { method: 'PUT', body: JSON.stringify(settings) }),

  clearAiSettings: () => request<AiConfigStatus>('/settings/ai', { method: 'DELETE' }),
}
