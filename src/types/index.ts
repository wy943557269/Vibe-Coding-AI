export interface Character {
  id: string
  name: string
  role: string
  description: string
}

export interface Chapter {
  id: string
  title: string
  content: string
  /** 本章目标 / 剧情提示，作为 AI 写本章的指令 */
  goal: string
  /** 本章摘要，作为后续章节的前情提要 */
  summary: string
  createdAt: number
  updatedAt: number
}

export interface OutlineItem {
  id: string
  title: string
  summary: string
  notes: string
  /** 关联的正式章节 id；未关联为 null */
  chapterId: string | null
}

export interface OutlineVolume {
  id: string
  title: string
  summary: string
  items: OutlineItem[]
}

export interface ChapterOutlineDigest {
  volumeTitle: string
  title: string
  summary: string
  notes: string
}

export interface Novel {
  id: string
  title: string
  genre: string
  premise: string
  /** 世界观设定：时代背景、规则体系、阵营等 */
  worldview: string
  /** 作品总纲：核心主线、起承转合、主题与关键转折 */
  outline: string
  /** 分卷 / 阶段章纲 */
  outlineVolumes: OutlineVolume[]
  characters: Character[]
  chapters: Chapter[]
  createdAt: number
  updatedAt: number
}

export type AiAction = 'continue' | 'write' | 'polish' | 'expand' | 'check' | 'summary' | 'custom'

export interface ChapterDigest {
  title: string
  summary: string
}

export interface AiRequestContext {
  action: AiAction
  instruction: string
  novel: Pick<Novel, 'title' | 'genre' | 'premise' | 'worldview' | 'outline' | 'characters'>
  chapterTitle: string
  chapterGoal: string
  chapterOutline: ChapterOutlineDigest | null
  previousSummaries: ChapterDigest[]
  content: string
  selection: string
}
