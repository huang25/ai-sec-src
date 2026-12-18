import type { EnterpriseConfig } from '@/api/backend/api/enterpriseConfig'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import Api from '@/api/'
import { EMPTY_ENTERPRISE_CONFIG } from '@/utils/brand'

export const useEnterpriseConfigStore = defineStore(
  'enterprise-config',
  () => {
    const config = ref<EnterpriseConfig>({ ...EMPTY_ENTERPRISE_CONFIG })
    const loaded = ref(false)

    const name = computed(() => config.value.name || EMPTY_ENTERPRISE_CONFIG.name)
    const slogan = computed(() => config.value.slogan || EMPTY_ENTERPRISE_CONFIG.slogan)

    async function load(force = false) {
      if (loaded.value && !force) {
        return
      }
      try {
        const data = await Api.enterpriseConfig.enterpriseConfigGetPublic({ showErrorMsg: false })
        if (data) {
          config.value = {
            platformLogoFull: data.platformLogoFull ?? '',
            logoSingle: data.logoSingle ?? '',
            name: data.name ?? '',
            slogan: data.slogan ?? '',
            loginBackground: data.loginBackground ?? '',
          }
        }
        loaded.value = true
      }
      catch {
        // 公开接口不可用时保留兜底值，不阻塞登录页渲染
        loaded.value = false
      }
    }

    return { config, loaded, name, slogan, load }
  },
  {
    // 只持久化配置值作为首屏兜底；loaded 不持久化，保证每次启动都重新拉取公开配置
    persist: { pick: ['config'] },
  },
)
