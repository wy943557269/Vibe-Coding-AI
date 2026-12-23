const TAG_SPLIT_REGEX = /[·,，、/;；|]+/u

/** 清理并去重标签列表，保留原有顺序 */
export function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const tag of tags) {
    const trimmed = tag.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

/** 将存储或输入的字符串解析为去重后的标签列表（保留连字符，如「都市诡异-西方」） */
export function parseTags(raw: string): string[] {
  if (!raw) return []
  return normalizeTags(raw.split(TAG_SPLIT_REGEX))
}

/** 将标签列表序列化为统一存储格式 */
export function formatTags(tags: string[]): string {
  return normalizeTags(tags).join(' · ')
}
