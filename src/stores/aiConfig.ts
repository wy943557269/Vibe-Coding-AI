import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '../services/api'
import { getEnvAiConfig, type AiConfig } from '../services/ai'

export const useAiConfigStore = defineStore('aiConfig', () => {
  // 初始先用环境变量兜底，随后从服务端读取已保存的配置
  const config = ref<AiConfig | null>(getEnvAiConfig())
  const loaded = ref(false)

  let loadPromise: Promise<void> | null = null

  function load(): Promise<void> {
    if (loaded.value) return Promise.resolve()
    if (!loadPromise) {
      loadPromise = (async () => {
        try {
          const stored = await api.getAiSettings()
          config.value = stored ?? getEnvAiConfig()
        } catch {
          // 接口不可用时退回环境变量配置
          config.value = getEnvAiConfig()
        } finally {
          loaded.value = true
          loadPromise = null
        }
      })()
    }
    return loadPromise
  }

  async function save(next: AiConfig | null) {
    if (next) {
      config.value = await api.saveAiSettings(next)
    } else {
      await api.clearAiSettings()
      config.value = getEnvAiConfig()
    }
  }

  return { config, loaded, load, save }
})
