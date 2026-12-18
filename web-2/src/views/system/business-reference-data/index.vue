<script setup lang="ts">
import { message } from 'ant-design-vue'
import { computed, onMounted, provide } from 'vue'
import { BUSINESS_REFERENCE_DATA_PERMISSIONS } from '@/api/backend/api/businessReferenceData'
import { useUserStore } from '@/store/modules/user'
import BusinessReferenceDataView from './components/BusinessReferenceDataView.vue'
import { businessReferenceDataContextKey } from './context.js'
import { useBusinessReferenceData } from './reference-table/useBusinessReferenceData.js'
import './reference-table/business-reference-data.css'

defineOptions({ name: 'SystemBusinessReferenceData' })
const user = useUserStore()
const canView = computed(() => user.perms.includes(BUSINESS_REFERENCE_DATA_PERMISSIONS.list))

const context = {
  /** 仅用于检测并迁移旧版本存在浏览器里的基础数据表 */
  get storageKey() {
    return `ai-sec-data-sources-web2-${user.userInfo.id}`
  },
  get userName() {
    return user.userInfo.nickname || user.userInfo.username || '当前用户'
  },
  get perms() {
    return user.perms
  },
  toast(text: string) {
    message.info(text)
  },
}
const businessReferenceData = useBusinessReferenceData(context)
provide(businessReferenceDataContextKey, { businessReferenceData })

onMounted(() => {
  if (canView.value) {
    businessReferenceData.init()
  }
})
</script>

<template>
  <section class="console-v02 business-reference-data-manager">
    <BusinessReferenceDataView v-if="canView" />
    <p v-else role="alert">
      当前账号未获得「业务基础数据」菜单权限，请联系管理员分配。
    </p>
  </section>
</template>
