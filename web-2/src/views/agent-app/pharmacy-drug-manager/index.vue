<script setup lang="ts">
import { message } from 'ant-design-vue'
import { computed, provide } from 'vue'
import PageHeading from '@/layout/shell/page-heading.vue'
import { useUserStore } from '@/store/modules/user'
import PharmacyView from './components/PharmacyView.vue'
import { prototypeContextKey } from './context.js'
import { usePharmacy } from './pharmacy/usePharmacy.js'
import './pharmacy/pharmacy.css'

defineOptions({ name: 'AgentAppPharmacyDrugManager' })
const user = useUserStore()
const canView = computed(() => user.perms.includes('agent-app:pharmacy-drug-manager:view'))
const context = {
  get storageKey() {
    return `ai-sec-pharmacy-manager-web2-${user.userInfo.id}`
  },
  get userName() {
    return user.userInfo.nickname || user.userInfo.username || '当前用户'
  },
  /** 当前用户角色标识（goods/quality/it/admin），用于审批节点操作控制 */
  get roles() {
    return user.roles
  },
  toast(text: string) {
    message.info(text)
  },
}
const pharmacy = usePharmacy(context)
provide(prototypeContextKey, {
  pharmacy,
  /** 按用户隔离的本地偏好前缀（如字段核对页的分栏宽度） */
  storageKey: context.storageKey,
  get roles() {
    return context.roles
  },
})
</script>

<template>
  <section class="console-v02 pharmacy-drug-manager">
    <!-- 列表视图才渲染页头；登记审核详情与资料管理页自带返回与标题；本页不展示「演示数据」标签。
         导入/导出等操作与外部系统管理页保持一致，下沉到列表面板工具条。 -->
    <PageHeading v-if="!pharmacy.current && !pharmacy.materialsDrug" :demo-label="false" />
    <PharmacyView v-if="canView" />
    <p v-else role="alert">
      当前账号未获得「药房药品管理」菜单权限，请联系管理员分配。
    </p>
  </section>
</template>
