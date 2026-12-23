<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { AiNotConfiguredError, streamAi } from '../services/ai'
import { useAiConfigStore } from '../stores/aiConfig'
import type { AiAction, AiRequestContext, Chapter, Novel } from '../types'
import { countWords } from '../utils/format'
import { findChapterOutline } from '../utils/outline'
import AiSettingsModal from './AiSettingsModal.vue'

const props = defineProps<{
  novel: Novel
  chapter: Chapter
  selection: string
}>()

const emit = defineEmits<{
  apply: [text: string, mode: 'append' | 'replace']
}>()

const actionOptions: { value: AiAction; label: string; hint: string }[] = [
  { value: 'continue', label: '续写', hint: '从正文末尾自然往下写' },
  { value: 'write', label: '生成本章', hint: '依据章节目标与前情提要撰写整章正文' },
  { value: 'polish', label: '润色', hint: '提升选中内容（或末段）的文字质感' },
  { value: 'expand', label: '扩写', hint: '把选中的片段（或末段）写得更具体' },
  { value: 'check', label: '设定检查', hint: '检查正文与设定、角色、前情是否矛盾' },
  { value: 'custom', label: '自定义', hint: '按你的指令自由生成' },
]

const aiConfigStore = useAiConfigStore()

const action = ref<AiAction>('continue')
const lastAction = ref<AiAction | null>(null)
const instruction = ref('')
const output = ref('')
const status = ref<'idle' | 'running' | 'done' | 'error'>('idle')
const errorMessage = ref('')
const progressText = ref('')
const copied = ref(false)
const showSettings = ref(false)
const outputRef = ref<HTMLPreElement | null>(null)

let controller: AbortController | null = null

const badgeLabel = computed(() => {
  if (aiConfigStore.loading && !aiConfigStore.loaded) return '读取配置…'
  if (aiConfigStore.loadError) return '配置加载失败'
  if (aiConfigStore.configured && aiConfigStore.status?.model) return aiConfigStore.status.model
  return '未配置模型'
})

const badgeTitle = computed(() => {
  if (aiConfigStore.loadError) return `配置读取失败：${aiConfigStore.loadError}，点击打开设置`
  if (aiConfigStore.configured) return '点击修改 AI 模型配置'
  return '尚未配置 AI 模型，点击立即配置'
})

const showUnconfiguredGuide = computed(() => aiConfigStore.loaded && !aiConfigStore.configured)

const actionHint = computed(() => actionOptions.find((item) => item.value === action.value)?.hint ?? '')

const previousSummaries = computed(() => {
  const chapters = props.novel.chapters
  const index = chapters.findIndex((chapter) => chapter.id === props.chapter.id)
  if (index <= 0) return []
  return chapters
    .slice(0, index)
    .filter((chapter) => chapter.summary.trim())
    .map((chapter) => ({ title: chapter.title || '未命名章节', summary: chapter.summary.trim() }))
})

const chapterOutline = computed(() => findChapterOutline(props.novel, props.chapter.id))

const contextSummary = computed(() => {
  const parts: string[] = []
  if (props.novel.premise || props.novel.worldview) parts.push('作品设定')
  if (props.novel.outline.trim()) parts.push('总纲')
  const outlineItemCount = props.novel.outlineVolumes.reduce((total, volume) => total + volume.items.length, 0)
  if (outlineItemCount) parts.push(`分卷章纲 ${outlineItemCount} 节`)
  if (props.novel.characters.length) parts.push(`${props.novel.characters.length} 个角色`)
  if (previousSummaries.value.length) parts.push(`前情提要 ${previousSummaries.value.length} 条`)
  if (chapterOutline.value) parts.push('本章章纲')
  if (props.chapter.goal.trim()) parts.push('本章目标')
  if (props.chapter.content.trim()) parts.push('正文末尾')
  if (props.selection.trim()) parts.push('选中片段')
  return parts.join(' · ')
})

const instructionPlaceholder = computed(() => {
  switch (action.value) {
    case 'continue':
      return '可选：希望接下来的情节走向、氛围或出场人物'
    case 'write':
      return '可选：叙事视角、节奏或希望出场的人物'
    case 'polish':
      return '可选：偏好的文风，例如更克制、更书面'
    case 'expand':
      return '可选：需要重点补充的细节'
    case 'check':
      return '可选：想重点核对的人物或设定'
    case 'custom':
      return '输入写作指令，例如：写一段主角与旧书店老板的对话'
  }
  return ''
})

const canGenerate = computed(() => {
  if (action.value === 'custom' && !instruction.value.trim()) return false
  return true
})

function openSettings() {
  showSettings.value = true
}

watch(output, async () => {
  await nextTick()
  const el = outputRef.value
  if (el) el.scrollTop = el.scrollHeight
})

watch(
  () => props.chapter.id,
  () => {
    controller?.abort()
    output.value = ''
    errorMessage.value = ''
    lastAction.value = null
    status.value = 'idle'
  },
)

watch(
  () => aiConfigStore.configured,
  (isConfigured) => {
    if (isConfigured && status.value === 'error' && errorMessage.value.includes('尚未配置 AI 模型')) {
      status.value = 'idle'
      errorMessage.value = ''
    }
  },
)

async function generate() {
  if (status.value === 'running' || !canGenerate.value) return
  if (!aiConfigStore.loaded) {
    await aiConfigStore.load()
  }
  if (!aiConfigStore.configured) {
    status.value = 'error'
    errorMessage.value = '尚未配置 AI 模型，请先完成设置。'
    showSettings.value = true
    return
  }

  controller?.abort()
  controller = new AbortController()
  output.value = ''
  errorMessage.value = ''
  progressText.value = ''
  lastAction.value = action.value
  status.value = 'running'

  const ctx: AiRequestContext = {
    action: action.value,
    instruction: instruction.value,
    novel: {
      title: props.novel.title,
      genre: props.novel.genre,
      premise: props.novel.premise,
      worldview: props.novel.worldview,
      outline: props.novel.outline,
      outlineVolumes: props.novel.outlineVolumes,
      characters: props.novel.characters,
    },
    chapterTitle: props.chapter.title,
    chapterGoal: props.chapter.goal.trim(),
    chapterOutline: chapterOutline.value,
    previousSummaries: previousSummaries.value,
    content: props.chapter.content,
    selection: props.selection.trim(),
  }

  try {
    for await (const piece of streamAi(ctx, {
      signal: controller.signal,
      onStatus: (text) => {
        progressText.value = text
      },
    })) {
      output.value += piece
    }
    if (output.value.trim()) {
      status.value = 'done'
    } else {
      status.value = 'error'
      errorMessage.value = '模型没有返回内容，请重试。'
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      status.value = output.value.trim() ? 'done' : 'idle'
    } else if (error instanceof AiNotConfiguredError) {
      status.value = 'error'
      errorMessage.value = error.message
      void aiConfigStore.load(true)
      showSettings.value = true
    } else {
      status.value = 'error'
      errorMessage.value = error instanceof Error ? error.message : '生成失败，请稍后重试。'
    }
  } finally {
    controller = null
    progressText.value = ''
  }
}

function stop() {
  controller?.abort()
}

function applyAppend() {
  if (!output.value.trim()) return
  emit('apply', output.value.trim(), 'append')
}

function applyReplace() {
  if (!output.value.trim() || !props.selection.trim()) return
  emit('apply', output.value.trim(), 'replace')
}

async function copyOutput() {
  if (!output.value.trim()) return
  try {
    await navigator.clipboard.writeText(output.value)
    copied.value = true
    window.setTimeout(() => {
      copied.value = false
    }, 1600)
  } catch {
    // 剪贴板不可用时静默忽略
  }
}

onMounted(() => {
  void aiConfigStore.load()
})

onUnmounted(() => controller?.abort())

defineExpose({ openSettings })
</script>

<template>
  <aside class="ai-panel">
    <header class="ai-header">
      <h2>AI 写作助手</h2>
      <button
        class="ai-badge"
        :class="{ unconfigured: !aiConfigStore.configured && aiConfigStore.loaded }"
        type="button"
        :title="badgeTitle"
        @click="openSettings"
      >
        {{ badgeLabel }}
      </button>
    </header>

    <div v-if="aiConfigStore.loadError" class="ai-banner error">
      <p>读取模型配置失败：{{ aiConfigStore.loadError }}</p>
      <div class="ai-banner-actions">
        <button class="btn btn-sm" type="button" @click="aiConfigStore.load(true)">重试</button>
        <button class="btn btn-primary btn-sm" type="button" @click="openSettings">手动配置</button>
      </div>
    </div>

    <div v-else-if="showUnconfiguredGuide" class="ai-banner">
      <p>尚未配置 AI 模型，已停用本地示例生成。可配置 OpenAI 兼容接口，或选择「Gemini 网页版」自动打开已登录的 Gemini 生成。</p>
      <button class="btn btn-primary btn-sm" type="button" @click="openSettings">配置 AI 模型</button>
    </div>

    <div class="ai-actions">
      <button
        v-for="item in actionOptions"
        :key="item.value"
        class="ai-action"
        :class="{ active: action === item.value }"
        type="button"
        :title="item.hint"
        @click="action = item.value"
      >
        {{ item.label }}
      </button>
    </div>
    <p class="ai-hint">{{ actionHint }}</p>
    <p class="ai-context">已带入：{{ contextSummary || '暂无上下文' }}</p>

    <label class="field-label" for="ai-instruction">补充要求</label>
    <textarea
      id="ai-instruction"
      v-model="instruction"
      class="textarea ai-instruction"
      rows="2"
      :placeholder="instructionPlaceholder"
      :disabled="status === 'running'"
    />

    <div class="ai-generate-row">
      <button
        v-if="status !== 'running'"
        class="btn btn-primary"
        type="button"
        :disabled="!canGenerate"
        @click="generate"
      >
        {{ showUnconfiguredGuide ? '去配置模型' : output ? '重新生成' : '开始生成' }}
      </button>
      <button v-else class="btn" type="button" @click="stop">停止生成</button>
      <span v-if="status === 'running'" class="ai-status" :title="progressText">{{ progressText || '生成中…' }}</span>
      <span v-else-if="status === 'done'" class="ai-status done">已生成 {{ countWords(output) }} 字</span>
      <span v-else-if="status === 'error'" class="ai-status error" :title="errorMessage">{{ errorMessage }}</span>
    </div>

    <div class="ai-output">
      <pre v-if="output" ref="outputRef" class="ai-output-text">{{ output }}</pre>
      <p v-else-if="showUnconfiguredGuide" class="ai-output-empty">
        请先点击上方「配置 AI 模型」选择生成方式：可填写 OpenAI 兼容接口，或选择「Gemini 网页版」自动打开已登录的 Gemini。
      </p>
      <p v-else class="ai-output-empty">选择上方能力并点击「开始生成」，结果会实时显示在这里。</p>
    </div>

    <footer class="ai-footer">
      <template v-if="lastAction !== 'check'">
        <button class="btn btn-primary" type="button" :disabled="!output.trim() || status === 'running'" @click="applyAppend">
          插入正文末尾
        </button>
        <button
          class="btn"
          type="button"
          :disabled="!output.trim() || !selection.trim() || status === 'running'"
          :title="selection.trim() ? '用生成结果替换当前选中的正文' : '请先在正文中选中一段文字'"
          @click="applyReplace"
        >
          替换选中
        </button>
      </template>
      <span v-else-if="output" class="ai-footer-note">设定检查结果仅供修改参考</span>
      <button class="btn btn-ghost" type="button" :disabled="!output.trim()" @click="copyOutput">
        {{ copied ? '已复制' : '复制' }}
      </button>
    </footer>

    <AiSettingsModal v-if="showSettings" @close="showSettings = false" />
  </aside>
</template>

<style scoped>
.ai-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 340px;
  flex-shrink: 0;
  height: 100%;
  padding: 16px;
  border-left: 1px solid var(--border);
  background: var(--bg-elev);
  overflow: hidden;
}

.ai-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ai-header h2 {
  font-size: 14px;
  font-weight: 600;
}

.ai-badge {
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 1px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font-size: 11px;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s, background 0.15s;
}

.ai-badge:hover {
  border-color: var(--accent);
  color: var(--accent-strong);
}

.ai-badge.unconfigured {
  border-color: var(--danger);
  background: rgba(176, 69, 47, 0.08);
  color: var(--danger);
}

.ai-banner {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--accent);
  border-radius: var(--radius-sm);
  background: var(--accent-soft);
  color: var(--text);
  font-size: 12px;
  line-height: 1.5;
}

.ai-banner.error {
  border-color: var(--danger);
  background: rgba(176, 69, 47, 0.08);
}

.ai-banner-actions {
  display: flex;
  gap: 8px;
}

.btn-sm {
  padding: 5px 10px;
  font-size: 12px;
}

.ai-actions {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  padding: 3px;
  border-radius: 10px;
  background: var(--bg-subtle);
}

.ai-action {
  padding: 6px 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
  transition: background 0.15s, color 0.15s, box-shadow 0.15s;
}

.ai-action:hover {
  color: var(--text);
}

.ai-action.active {
  background: var(--bg-elev);
  color: var(--accent-strong);
  font-weight: 600;
  box-shadow: var(--shadow-sm);
}

.ai-hint {
  color: var(--text-muted);
  font-size: 12px;
}

.ai-context {
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1.6;
}

.ai-instruction {
  resize: none;
  font-size: 13px;
}

.ai-generate-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 34px;
}

.ai-status {
  color: var(--text-secondary);
  font-size: 12px;
}

.ai-status.done {
  color: var(--success);
}

.ai-status.error {
  color: var(--danger);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-output {
  flex: 1;
  min-height: 120px;
  overflow-y: auto;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
}

.ai-output-text {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 14px;
  line-height: 1.9;
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-output-empty {
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.7;
}

.ai-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.ai-footer .btn {
  padding: 6px 12px;
  font-size: 12px;
}

.ai-footer-note {
  color: var(--text-muted);
  font-size: 11px;
}
</style>
