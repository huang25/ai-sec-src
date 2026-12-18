<template>
  <GatewayService initial-tab="channels" />
</template>

<script lang="ts" setup>
  import GatewayService from '../service/index.vue';

  /** 薄壳：复用合并后的「模型服务」页，默认落在「渠道管理」tab。
   *  保留原路由组件名，兼容 keep-alive 与后端菜单的组件路径 gateway/channel。
   *  注意：template 必须保持单元素根，根级不要放注释（否则编译为 Fragment，
   *  Transition/KeepAlive 切换会 insertBefore 失败导致页面空白）。 */
  defineOptions({
    name: 'GwChannel',
  });
</script>