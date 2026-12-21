import type { Novel } from '../types'

export function buildNovelText(novel: Novel): string {
  const lines: string[] = [`《${novel.title}》`]
  if (novel.genre) lines.push(`类型：${novel.genre}`)
  if (novel.premise) lines.push('', novel.premise)
  lines.push('', '='.repeat(24), '')
  for (const chapter of novel.chapters) {
    lines.push(chapter.title || '未命名章节', '', chapter.content.trim(), '', '')
  }
  return lines.join('\n')
}

export function exportNovelAsText(novel: Novel) {
  const blob = new Blob([buildNovelText(novel)], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${novel.title || '未命名作品'}.txt`
  link.click()
  URL.revokeObjectURL(url)
}
