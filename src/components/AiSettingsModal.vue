<script setup lang="ts">
import { computed, ref } from 'vue'
import { useAiConfigStore } from '../stores/aiConfig'
import BaseModal from './BaseModal.vue'

const emit = defineEmits<{
  close: []
}>()

const store = useAiConfigStore()

const form = ref({
  baseUrl: store.config?.baseUrl ?? '',
  apiKey: store.config?.apiKey ?? '',
  model: store.config?.model ?? '',
})

const saving = ref(false)
const errorMessage = ref('')

const canSave = computed(() => Boolean(form.value.baseUrl.trim() && form.value.apiKey.trim() && form.value.model.trim()))

async function save() {
  if (!canSave.value || saving.value) return
  saving.value = true
  errorMessage.value = ''
  try {
    await store.save({
      baseUrl: form.value.baseUrl.trim().replace(/\/+$/, ''),
      apiKey: form.value.apiKey.trim(),
      model: form.value.model.trim(),
    })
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
    await store.save(null)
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
      填写任意 OpenAI 兼容接口即可接入真实模型；留空或清除后回退到本地模拟生成。
      配置保存在服务端数据库，密钥会直接发送到上面的地址，仅适合本地开发调试。
    </p>

    <label class="field">
      <span class="field-label">接口地址 Base URL</span>
      <input v-model="form.baseUrl" class="input" type="text" placeholder="例如：https://api.deepseek.com/v1" />
    </label>

    <label class="field">
      <span class="field-label">API Key</span>
      <input v-model="form.apiKey" class="input" type="password" placeholder="sk-..." autocomplete="off" />
    </label>

    <label class="field">
      <span class="field-label">模型名称</span>
      <input v-model="form.model" class="input" type="text" placeholder="例如：deepseek-chat / gpt-4o-mini" />
    </label>

    <p v-if="errorMessage" class="settings-error">{{ errorMessage }}</p>

    <template #footer>
      <button class="btn btn-ghost" type="button" :disabled="saving" @click="clearConfig">清除配置</button>
      <button class="btn" type="button" :disabled="saving" @click="emit('close')">取消</button>
      <button class="btn btn-primary" type="button" :disabled="!canSave || saving" @click="save">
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

.settings-error {
  color: var(--danger);
  font-size: 12px;
}
</style>
