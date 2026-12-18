import { ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { useIdle } from '@vueuse/core';
import { useRoute } from 'vue-router';
import { store } from '@/store';
import { LOGIN_NAME } from '@/router/constant';
import { request } from '@/utils/request';

// 长时间不操作默认锁屏时间
const initTime = 60 * 60 * 1000; // 60 分钟

export type LockscreenState = {
  isLock: boolean; // 是否锁屏
  lockTime: number;
};

export const useLockscreenStore = defineStore(
  'lockscreen',
  () => {
    const route = useRoute();
    const { idle } = useIdle(initTime);
    const isLock = ref(false);

    const setLock = (lock: boolean) => {
      isLock.value = lock;
    };

    /** 统一由后端校验当前登录密码，兼容没有本地密码摘要的存量会话。 */
    const verifyLockPwd = (password: string) => {
      return request<boolean>('/api/account/unlock', {
        method: 'POST',
        data: { password },
        showErrorMsg: false,
      });
    };

    watch(idle, (idleValue) => {
      if (route.name === LOGIN_NAME) {
        setLock(false);
        return;
      }

      if (idleValue) {
        setLock(true);
      }
    });

    return {
      isLock,
      setLock,
      verifyLockPwd,
    };
  },
  {
    persist: { pick: ['isLock'] },
  },
);

// 在组件setup函数外使用
export function useLockscreenStoreWithOut() {
  return useLockscreenStore(store);
}
