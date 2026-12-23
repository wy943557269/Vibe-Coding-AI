<script setup lang="ts">
import { computed, ref } from 'vue'
import { useAiConfigStore } from '../stores/aiConfig'
import type { AiProvider } from '../types'
import BaseModal from './BaseModal.vue'

const emit = defineEmits<{
  close: []
}>()

const store = useAiConfigStore()

const providerOptions: { value: AiProvider; label: string; hint: string }[] = [
  { value: 'gemini-web', label: 'Gemini 网页版', hint: '自动打开本机已登录的 Gemini 并返回生成结果' },
  { value: 'openai', label: 'OpenAI 兼容接口', hint: '填写 Base URL / API Key / 模型名称，由后端代理调用' },
]

const initialBaseUrl = store.status?.provider === 'openai' ? store.status.baseUrl : ''
const hasStoredDbKey = computed(
  () => store.status?.source === 'database' && store.status.provider === 'openai' && Boolean(store.status.hasApiKey),
)

const form = ref({
  provider: (store.status?.provider ?? 'gemini-web') as AiProvider,
  baseUrl: initialBaseUrl,
  apiKey: '',
  model: store.status?.provider === 'openai' ? store.status.model : '',
})

const saving = ref(false)
const errorMessage = ref('')

const normalizedBaseUrl = computed(() => form.value.baseUrl.trim().replace(/\/+$/, ''))
const reusingStoredKey = computed(
  () => hasStoredDbKey.value && !form.value.apiKey.trim() && normalizedBaseUrl.value === initialBaseUrl,
)

const statusText = computed(() => {
  if (!store.status?.configured) return '当前未配置模型，已停用本地模拟生成。'
  if (store.status.provider === 'gemini-web') {
    return `当前使用 Gemini 网页版生成（自动打开本机已登录的 Gemini）`
  }
  return store.status.source === 'database'
    ? `当前使用数据库配置：${store.status.model}`
    : `当前使用服务端环境变量配置：${store.status.model}`
})

const canSave = computed(() => {
  if (form.value.provider === 'gemini-web') return true
  if (!normalizedBaseUrl.value || !form.value.model.trim()) return false
  return Boolean(form.value.apiKey.trim() || reusingStoredKey.value)
})

function validateUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

async function save() {
  if (!canSave.value || saving.value) return
  if (form.value.provider === 'openai' && !validateUrl(normalizedBaseUrl.value)) {
    errorMessage.value = '接口地址格式不正确，请填写完整的 http:// 或 https:// 地址'
    return
  }
  saving.value = true
  errorMessage.value = ''
  try {
    if (form.value.provider === 'gemini-web') {
      await store.save({ provider: 'gemini-web' })
    } else {
      await store.save({
        provider: 'openai',
        baseUrl: normalizedBaseUrl.value,
        apiKey: form.value.apiKey.trim() || undefined,
        model: form.value.model.trim(),
      })
    }
    emit('close')
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '保存失败，请稍后重试'
  } finally {
    saving.value = false
  }
}

async function clearConfig() {
  if (saving.value) return
  saving.value = true
  errorMessage.value = ''
  try {
    await store.clear()
    emit('close')
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '清除失败，请稍后重试'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <BaseModal title="AI 模型设置" @close="emit('close')">
    <p class="settings-note">
      选择内容生成方式。配置保存在服务端数据库；生成时会自动带入作品的简介、世界观、总纲、分卷章纲、角色、前情提要、本章目标与正文上下文。
    </p>

    <p class="settings-status" :class="{ configured: store.configured }">
      {{ statusText }}
    </p>

    <form id="ai-settings-form" class="settings-form" @submit.prevent="save">
      <div class="field">
        <span class="field-label">生成方式</span>
        <div class="provider-options">
          <button
            v-for="item in providerOptions"
            :key="item.value"
            class="provider-option"
            :class="{ active: form.provider === item.value }"
            type="button"
            :disabled="saving"
            @click="form.provider = item.value; errorMessage = ''"
          >
            <span class="provider-label">{{ item.label }}</span>
            <span class="provider-hint">{{ item.hint }}</span>
          </button>
        </div>
      </div>

      <template v-if="form.provider === 'gemini-web'">
        <p class="settings-note">
          生成时会自动同步本机 Chrome 的登录状态并打开 Gemini 网页版，按本书的分卷与章纲架构发送提示词，生成结果会流式返回到 AI 面板。若未检测到已登录状态，会保留浏览器窗口等待你登录 Google 账号。
        </p>
      </template>

      <template v-else>
        <label class="field">
          <span class="field-label">接口地址 Base URL</span>
          <input
            v-model="form.baseUrl"
            class="input"
            type="text"
            placeholder="例如：https://api.deepseek.com/v1"
            :disabled="saving"
            @input="errorMessage = ''"
          />
        </label>

        <label class="field">
          <span class="field-label">API Key</span>
          <input
            v-model="form.apiKey"
            class="input"
            type="password"
            :placeholder="reusingStoredKey ? '已保存 API Key，留空保持不变' : 'sk-...'"
            autocomplete="off"
            :disabled="saving"
            @input="errorMessage = ''"
          />
        </label>

        <label class="field">
          <span class="field-label">模型名称</span>
          <input
            v-model="form.model"
            class="input"
            type="text"
            placeholder="例如：deepseek-chat / gpt-4o-mini"
            :disabled="saving"
            @input="errorMessage = ''"
          />
        </label>
      </template>
    </form>

    <p v-if="errorMessage" class="settings-error">{{ errorMessage }}</p>

    <template #footer>
      <button
        v-if="store.status?.source === 'database'"
        class="btn btn-ghost"
        type="button"
        :disabled="saving"
        @click="clearConfig"
      >
        清除配置
      </button>
      <button class="btn" type="button" :disabled="saving" @click="emit('close')">取消</button>
      <button
        class="btn btn-primary"
        type="submit"
        form="ai-settings-form"
        :disabled="!canSave || saving"
      >
        {{ saving ? '保存中…' : '保存并启用' }}
      </button>
    </template>
  </BaseModal>
</template>

<style scoped>
.settings-note {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.7;
}

.settings-status {
  color: var(--danger);
  font-size: 12px;
}

.settings-status.configured {
  color: var(--success);
}

.settings-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.provider-options {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.provider-option {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
  color: var(--text-secondary);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s, color 0.15s;
}

.provider-option:hover {
  border-color: var(--accent);
}

.provider-option.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--text);
}

.provider-label {
  font-size: 13px;
  font-weight: 600;
}

.provider-hint {
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.5;
}

.settings-error {
  color: var(--danger);
  font-size: 12px;
}
</style>
