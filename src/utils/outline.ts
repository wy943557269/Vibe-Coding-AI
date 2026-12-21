import type { ChapterOutlineDigest, Novel } from '../types'

/** 查找指定正式章节关联的章纲摘要；若未关联则返回 null */
export function findChapterOutline(novel: Novel, chapterId: string): ChapterOutlineDigest | null {
  if (!chapterId) return null
  for (const volume of novel.outlineVolumes) {
    const matched = volume.items.find((item) => item.chapterId === chapterId)
    if (!matched) continue
    if (!matched.title.trim() && !matched.summary.trim() && !matched.notes.trim()) return null
    return {
      volumeTitle: volume.title.trim(),
      title: matched.title.trim(),
      summary: matched.summary.trim(),
      notes: matched.notes.trim(),
    }
  }
  return null
}

/** 统计整部作品的章纲节点总数 */
export function countOutlineItems(novel: Novel): number {
  return novel.outlineVolumes.reduce((total, volume) => total + volume.items.length, 0)
}
