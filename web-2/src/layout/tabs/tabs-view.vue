<template>
  <div class="tabs-view is-plain">
    <div class="tabs-view-content">
      <router-view v-slot="{ Component }">
        <keep-alive v-if="Component" :include="keepAliveComponents">
          <component :is="Component" :key="route.fullPath" />
        </keep-alive>
      </router-view>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { computed } from 'vue';
  import { useRoute } from 'vue-router';
  import { useKeepAliveStore } from '@/store/modules/keepAlive';

  // 窗口导航统一放在外壳顶部，页面内容保留原有缓存并直接呈现。
  const route = useRoute();
  const keepAliveStore = useKeepAliveStore();
  const keepAliveComponents = computed(() => keepAliveStore.list);
</script>

<style scoped>
  .tabs-view-content { height: auto; padding: 0; overflow: visible; }
</style>
