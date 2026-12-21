<script setup lang="ts">
import { computed, onMounted, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import WriterWorkspace from '../components/WriterWorkspace.vue'
import { useNovelStore } from '../stores/novels'

const route = useRoute()
const router = useRouter()
const store = useNovelStore()

const novel = computed(() => store.getNovel(String(route.params.id)))

onMounted(() => {
  void store.ensureLoaded()
})

watchEffect(() => {
  if (store.loaded && route.name === 'writer' && !novel.value) {
    router.replace('/')
  }
})
</script>

<template>
  <WriterWorkspace v-if="novel" :novel="novel" />
  <div v-else-if="store.loadError" class="not-found">
    <p>{{ store.loadError }}</p>
    <button class="btn" type="button" @click="store.ensureLoaded()">重试</button>
  </div>
  <div v-else class="not-found">
    <p>{{ store.loaded ? '作品不存在或已被删除。' : '正在加载作品…' }}</p>
    <router-link v-if="store.loaded" class="btn" to="/">返回书架</router-link>
  </div>
</template>
