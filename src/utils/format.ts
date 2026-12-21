import type { Novel } from '../types'

const shortDate = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' })
const fullDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' })

export function countWords(text: string): number {
  return text.replace(/\s+/g, '').length
}

export function countNovelWords(novel: Novel): number {
  return novel.chapters.reduce((total, chapter) => total + countWords(chapter.content), 0)
}

export function formatDate(timestamp: number): string {
  const date = new Date(timestamp)
  const now = new Date()
  return date.getFullYear() === now.getFullYear() ? shortDate.format(date) : fullDate.format(date)
}
