<template>
  <div class="ay-scope">
    <slot />
  </div>
</template>

<script lang="ts" setup>
  /**
   * front 原型 UI 作用域标记
   *
   * `src/styles/front/*` 中的原型样式全部收敛在 `.ay-scope` 下。
   * 布局层（`src/layout/index.vue`）已经渲染了 `.ay-scope > .ay-page.ay-console.console-v02`，
   * 因此布局内的页面**不需要**重复包裹；
   * 脱离布局独立渲染的页面（如登录页）才需要用它。如需完整的 prototype 上下文，
   * 请自行在页面内补 `.ay-page console-v02`。
   */
  defineOptions({
    name: 'FrontScope',
  });
</script>
