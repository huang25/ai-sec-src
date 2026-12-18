<template>
  <div
    :class="{ unLockLogin: isShowForm }"
    class="lockscreen"
    @click="showUnlockForm"
    @keyup="showUnlockForm"
    @mousedown.stop
    @contextmenu.prevent
  >
    <template v-if="!isShowForm">
      <div class="lock-box">
        <div class="lock">
          <span class="lock-icon" title="解锁屏幕">
            <Icon icon="ant-design:lock-outlined" size="30" />
          </span>
        </div>
        <h6 class="tips">点击任意位置解锁</h6>
      </div>
      <!-- 小米 / 华为 充电-->
      <component
        v-if="isAvailable"
        :is="BatteryComp"
        :battery="battery"
        :battery-status="batteryStatus"
        :calc-discharging-time="calcDischargingTime"
      />
      <div class="local-time">
        <div class="time">{{ hour }}:{{ minute }}</div>
        <div class="date">{{ month }}月{{ day }}号，星期{{ week }}</div>
      </div>
      <div class="computer-status">
        <span :class="{ offline: !online }" class="network">
          <Icon icon="ant-design:wifi-outlined" size="30" class="network" />
        </span>
        <Icon icon="ant-design:api-outlined" size="30" />
      </div>
    </template>
    <template v-else>
      <form
        class="login-box"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lockscreen-title"
        @click.stop
        @submit.prevent="onLogin"
      >
        <h2 id="lockscreen-title">解锁屏幕</h2>
        <Avatar :size="64" :src="getAvatarUrl(userStore.userInfo.avatar)">
          <template #icon>
            <Icon icon="ant-design:user-outlined" size="50" />
          </template>
        </Avatar>
        <div class="username">{{ userStore.userInfo.username }}</div>
        <ConsoleInput
          v-model:value="password"
          type="password"
          autofocus
          autocomplete="current-password"
          aria-label="登录密码"
          :aria-invalid="!!error"
          :aria-describedby="error ? 'lockscreen-error' : undefined"
          placeholder="请输入登录密码"
          @input="error = ''"
        />
        <p v-if="error" id="lockscreen-error" class="lock-error" role="alert">{{ error }}</p>
        <div class="lock-actions">
          <a-button html-type="button" :disabled="unlocking" @click="hideLockForm">返回</a-button>
          <a-button type="primary" html-type="submit" :loading="unlocking">进入系统</a-button>
        </div>
      </form>
    </template>
  </div>
</template>

<script setup lang="ts">
  import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
  import { defineAsyncComponent, ref } from 'vue';
  import { Avatar } from 'ant-design-vue';
  import { useRoute, useRouter } from 'vue-router';
  import { getAvatarUrl } from '@/utils/avatar';
  import { useOnline } from '@/hooks/useOnline';
  import { useTime } from '@/hooks/useTime';
  import { useBattery } from '@/hooks/useBattery';
  import { useLockscreenStore } from '@/store/modules/lockscreen';
  import { useUserStore } from '@/store/modules/user';
  import { Icon } from '@/components/basic/icon';
  import { LOGIN_NAME } from '@/router/constant';

  const lockscreenStore = useLockscreenStore();
  const userStore = useUserStore();
  const route = useRoute();
  const router = useRouter();
  // 获取本地时间
  const { month, day, hour, minute, week } = useTime();
  const { online } = useOnline();

  const { battery, batteryStatus, calcDischargingTime, isAvailable } = useBattery();

  const BatteryComp = defineAsyncComponent(() => {
    return Math.random() > 0.49 ? import('./huawei-charge.vue') : import('./xiaomi-charge.vue');
  });

  const isShowForm = ref(false);
  const password = ref('');
  const error = ref('');
  const unlocking = ref(false);

  /** 锁屏空白处任意点击都进入密码输入；已展开时不再重复切换 */
  const showUnlockForm = () => {
    if (!isShowForm.value) isShowForm.value = true;
  };

  // 登录
  const onLogin = async () => {
    if (unlocking.value) return;
    const pwd = password.value;

    if (pwd === '') { error.value = '请输入密码'; return; }

    unlocking.value = true;
    error.value = '';
    try {
      if (await lockscreenStore.verifyLockPwd(pwd)) {
        unlockScreen();
      } else {
        error.value = '密码错误，请重新输入';
      }
    } catch (err: any) {
      const code = Number(err.code ?? err.response?.status);
      if ([401, 1101, 1105].includes(code)) {
        const redirect = route.fullPath;
        userStore.clearLoginStatus();
        await router.replace({ name: LOGIN_NAME, query: { redirect } });
      } else {
        error.value = err.message || '解锁失败，请稍后重试';
      }
    } finally {
      unlocking.value = false;
    }
  };

  /** 隐藏锁屏输入表单 */
  const hideLockForm = () => {
    isShowForm.value = false;
    password.value = '';
    error.value = '';
  };

  // 登录密码校验通过后解锁
  const unlockScreen = () => {
    isShowForm.value = false;
    lockscreenStore.setLock(false);
  };
</script>

<style lang="less" scoped>
  .lockscreen {
    display: flex;
    position: fixed;
    z-index: 9999;
    inset: 0;
    overflow: hidden;
    background: #000;
    color: white;

    &.unLockLogin {
      background-color: rgb(25 28 34 / 78%);
      backdrop-filter: blur(7px);
    }

    .setting-box,
    .login-box {
      display: flex;
      position: absolute;
      top: 50%;
      left: 50%;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      width: min(400px, calc(100% - 32px));
      max-height: calc(100dvh - 32px);
      overflow-y: auto;
      padding: 24px;
      border: 1px solid var(--ui-line, #e9e9f0);
      border-radius: 16px;
      background: #fff;
      color: var(--ui-text, #1a1a1a);
      box-shadow: 0 16px 48px rgb(0 0 0 / 18%);
      transform: translate(-50%, -50%);

      > * {
        margin-bottom: 12px;
      }

      .username {
        font-size: 16px;
        font-weight: 500;
      }
    }

    .login-box h2 { margin: 0 0 16px; color: var(--ui-text, #1a1a1a); font-size: 18px; line-height: 26px; font-weight: 600; }
    .lock-actions { display: flex; justify-content: flex-end; gap: 12px; width: 100%; margin: 8px 0 0; }
    .lock-actions .ant-btn { flex: 0 0 auto; min-width: 88px; height: 44px; border-radius: 8px; font-size: 14px; }
    .lock-actions .ant-btn-default { border-color: var(--ui-line, #e9e9f0); background: #f2f3f7; color: #4d4d4d; }
    .lock-actions .ant-btn-primary { border-color: transparent; background: var(--ui-primary-gradient, #4a53f8); color: #fff; }
    .login-box .lock-error { align-self: stretch; margin: -6px 0 8px; color: var(--ui-danger, #ff6048); font-size: 13px; line-height: 20px; }

    .lock-box {
      position: absolute;
      top: 12vh;
      left: 50%;
      transform: translateX(-50%);
      font-size: 32px;

      .tips {
        color: white;
        cursor: text;
      }

      .lock {
        display: flex;
        justify-content: center;

        .lock-icon {
          cursor: pointer;

          .anticon-unlock {
            display: none;
          }

          &:hover .anticon-unlock {
            display: initial;
          }

          &:hover .anticon-lock {
            display: none;
          }
        }
      }
    }

    .local-time {
      position: absolute;
      bottom: 60px;
      left: 60px;
      font-family: helvetica;

      .time {
        font-size: 32px;
      }

      .date {
        font-size: 32px;
      }
    }

    .computer-status {
      position: absolute;
      right: 60px;
      bottom: 60px;
      font-size: 28px;

      > * {
        margin-left: 14px;
      }

      .network {
        position: relative;

        &.offline::before {
          content: '';
          position: absolute;
          z-index: 10;
          top: 50%;
          left: 50%;
          width: 2px;
          height: 28px;
          transform: translate(-50%, -50%) rotate(45deg);
          background-color: red;
        }
      }
    }
  }
</style>
