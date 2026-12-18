<template>
  <div class="console-navigation">
    <div v-for="item in items" :key="item.id" class="console-nav-entry">
      <template v-if="item.children">
        <button
          type="button"
          class="console-nav-primary"
          :class="{ 'has-active': groupActive(item) }"
          :aria-expanded="expanded === item.id"
          :aria-controls="`console-nav-${item.id}`"
          @click="toggle(item.id)"
        >
          <ConsoleNavIcon :name="item.id" class="console-nav-icon" />
          <span>{{ item.label }}</span>
          <ConsoleNavIcon name="chevron" class="console-nav-chevron" :class="{ expanded: expanded === item.id }" />
        </button>
        <div v-show="expanded === item.id" :id="`console-nav-${item.id}`" class="console-nav-children">
          <button
            v-for="child in item.children"
            :key="child.id"
            type="button"
            class="console-nav-child"
            :class="{ active: isConsoleNavActive(child, route) }"
            :aria-current="isConsoleNavActive(child, route) ? 'page' : undefined"
            @click="child.route && go(child.route)"
          >
            {{ child.label }}
          </button>
        </div>
      </template>
      <button
        v-else
        type="button"
        class="console-nav-primary"
        :class="{ active: isConsoleNavActive(item, route) }"
        :aria-current="isConsoleNavActive(item, route) ? 'page' : undefined"
        @click="item.route && go(item.route)"
      >
        <ConsoleNavIcon :name="item.id" class="console-nav-icon" />
        <span>{{ item.label }}</span>
      </button>
    </div>
  </div>
</template>

<script lang="ts" setup>
  import { ref, watch } from 'vue';
  import { useRoute, useRouter, type RouteRecordRaw } from 'vue-router';
  import ConsoleNavIcon from './ConsoleNavIcon.vue';
  import { isConsoleNavActive, type ConsoleNavItem } from './console-navigation';

  defineOptions({ name: 'SideNav' });
  const props = defineProps<{ items: ConsoleNavItem[] }>();
  const route = useRoute();
  const router = useRouter();
  const expanded = ref<string | null>(null);

  function groupActive(item: ConsoleNavItem) {
    return item.children?.some(child => isConsoleNavActive(child, route)) ?? false;
  }

  function toggle(id: string) {
    expanded.value = expanded.value === id ? null : id;
  }

  watch([() => route.fullPath, () => props.items], () => {
    expanded.value = props.items.find(groupActive)?.id ?? null;
  }, { immediate: true });

  /** 保留原有点击行为：外链新窗口，其余走原路由。 */
  function go(item: RouteRecordRaw) {
    const { isExt, extOpenMode } = item.meta || {};
    if (isExt && extOpenMode !== 2) {
      window.open(item.path);
      return;
    }
    if (item.name) {
      router.push({ name: item.name });
    } else {
      router.push(item.path);
    }
  }
</script>
