import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '../services/api'
import type { AiConfigStatus, SaveAiSettingsInput } from '../types'

export const useAiConfigStore = defineStore('aiConfig', () => {
  const status = ref<AiConfigStatus | null>(null)
  const loaded = ref(false)
  const loading = ref(false)
  const loadError = ref('')

  const configured = computed(() => Boolean(status.value?.configured))

  let loadPromise: Promise<void> | null = null

  function load(force = false): Promise<void> {
    if (loaded.value && !force) return Promise.resolve()
    if (!loadPromise) {
      loadPromise = (async () => {
        loading.value = true
        loadError.value = ''
        try {
          status.value = await api.getAiSettings()
          loaded.value = true
        } catch (error) {
          loadError.value = error instanceof Error ? error.message : '读取模型配置失败'
        } finally {
          loading.value = false
          loadPromise = null
        }
      })()
    }
    return loadPromise
  }

  async function save(input: SaveAiSettingsInput) {
    status.value = await api.saveAiSettings(input)
    loaded.value = true
    loadError.value = ''
    return status.value
  }

  async function clear() {
    status.value = await api.clearAiSettings()
    loaded.value = true
    loadError.value = ''
    return status.value
  }

  return { status, configured, loaded, loading, loadError, load, save, clear }
})
