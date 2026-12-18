<template>
  <main class="login-page">
    <div class="login-artwork" aria-hidden="true">
      <div class="login-background-canvas">
        <template v-if="backgroundUrl">
          <img class="login-background-configured" :src="backgroundUrl" alt="" />
        </template>
        <template v-else>
          <img class="login-background-right" :src="loginBackgroundRight" alt="" />
          <img class="login-background-left" :src="loginBackgroundLeft" alt="" />
        </template>
      </div>
    </div>
    <header class="login-header-brand" :aria-label="brandName">
      <span class="login-header-logo-frame"><img class="login-header-logo" :src="logoFullUrl" alt="" /></span>
      <span class="login-header-divider" aria-hidden="true" />
      <span class="login-header-slogan">{{ slogan }}</span>
    </header>
    <div class="login-stage">
      <section class="login-card" aria-labelledby="login-title">
        <div class="login-card-brand" :aria-label="brandName">
          <img :src="logoSingleUrl" alt="" />
        </div>
        <h1 id="login-title">欢迎使用{{ brandName }}</h1>
        <p class="login-card-subtitle">请输入用户名和密码登录</p>
        <a-form layout="vertical" :model="loginFormModel" @submit.prevent="handleSubmit">
          <a-form-item label="用户名" name="username">
            <ConsoleInput v-model:value="loginFormModel.username" placeholder="请输入用户名" autocomplete="username" aria-label="用户名" />
          </a-form-item>
          <a-form-item label="密码" name="password">
            <ConsoleInput v-model:value="loginFormModel.password" type="password" placeholder="请输入密码" autocomplete="current-password" aria-label="密码" />
          </a-form-item>
          <a-form-item v-if="captchaEnabled" label="验证码" name="verifyCode">
            <ConsoleInput v-model:value="loginFormModel.verifyCode" placeholder="请输入验证码" :maxlength="4" autocomplete="off" aria-label="验证码">
              <template #suffix>
                <button class="login-captcha" type="button" aria-label="刷新验证码" @click="updateCaptcha"><img :src="captcha" alt="图形验证码" /></button>
              </template>
            </ConsoleInput>
          </a-form-item>
          <a-button class="login-submit" type="primary" html-type="submit" :loading="loading" :disabled="captchaLoading || !loginFormModel.username.trim() || !loginFormModel.password || (captchaEnabled && !loginFormModel.verifyCode)" block>登录</a-button>
        </a-form>
      </section>
    </div>
  </main>
</template>

<script setup lang="ts">
import loginBackgroundLeft from '@/assets/login/background-left-v2.png';
import loginBackgroundRight from '@/assets/login/background-right-v2.png';
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
  import { computed, ref } from 'vue';
  import { useRoute, useRouter } from 'vue-router';
  import { message, Modal } from 'ant-design-vue';
  import { useEnterpriseConfigStore } from '@/store/modules/enterpriseConfig';
  import { useUserStore } from '@/store/modules/user';
  import Api from '@/api/';
  import { to } from '@/utils/awaitTo';
  import { getLoginBackgroundUrl, getLogoSingleUrl, getPlatformLogoFullUrl } from '@/utils/brand';

  const route = useRoute();
  const router = useRouter();
  const userStore = useUserStore();
  const brandStore = useEnterpriseConfigStore();

  const brandName = computed(() => brandStore.name);
  const slogan = computed(() => brandStore.slogan);
  const logoFullUrl = computed(() => getPlatformLogoFullUrl(brandStore.config.platformLogoFull));
  const logoSingleUrl = computed(() => getLogoSingleUrl(brandStore.config.logoSingle));
  const backgroundUrl = computed(() => getLoginBackgroundUrl(brandStore.config.loginBackground));

  const loading = ref(false);
  const captcha = ref('');
  // 是否开启图形验证码，由后端 LOGIN_CAPTCHA_ENABLED 控制（本地开发可关闭）
  const captchaEnabled = ref<boolean>();
  const captchaLoading = ref(false);
  const loginFormModel = ref({
    username: '',
    password: '',
    verifyCode: '',
    captchaId: '',
  });

  const updateCaptcha = async () => {
    if (captchaLoading.value) {
      return;
    }
    captchaLoading.value = true;
    const [error, data] = await to(Api.captcha.captchaCaptchaByImg({ width: 100, height: 50 }));
    captchaLoading.value = false;
    if (error) {
      return;
    }
    captchaEnabled.value = data.enabled === true;
    if (!captchaEnabled.value) {
      loginFormModel.value.captchaId = '';
      loginFormModel.value.verifyCode = '';
      return;
    }
    captcha.value = data.img;
    loginFormModel.value.captchaId = data.id;
  };
  updateCaptcha();

  const handleSubmit = async () => {
    const { username, password, verifyCode } = loginFormModel.value;
    if (username.trim() == '' || password.trim() == '') {
      return message.warning('用户名或密码不能为空！');
    }
    if (captchaLoading.value) {
      return;
    }
    if (captchaEnabled.value === undefined) {
      await updateCaptcha();
      if (captchaEnabled.value === undefined) {
        return;
      }
    }
    if (captchaEnabled.value && !verifyCode) {
      return message.warning('请输入验证码！');
    }
    message.loading('登录中...', 0);
    loading.value = true;
    // params.password = md5(password)

    const [err] = await to(userStore.login(loginFormModel.value));
    if (err) {
      Modal.error({
        maskClosable: false,
        title: () => '提示',
        content: () => err.message,
      });
      updateCaptcha();
    } else {
      message.success('登录成功！');
      setTimeout(() => router.replace((route.query.redirect as string) || '/'));
    }
    loading.value = false;
    message.destroy();
  };
</script>

<style lang="less" scoped>
.login-page {
  position: fixed;
  inset: 0;
  isolation: isolate;
  width: 100%;
  height: 100dvh;
  overscroll-behavior: none;
  overflow: hidden;
  background: #f7f7fc;
  color: #1a1a1a;
  font-family: 'PingFang SC', 'Microsoft YaHei', sans-serif;
}
.login-artwork {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  z-index: -1;
  background: #d9e7fc;
}
.login-background-canvas {
  position: absolute;
  left: 50%; top: 50%;
  width: max(100vw, calc(100dvh * 2400 / 1261.297));
  aspect-ratio: 2400 / 1261.297;
  transform: translate(-50%, -50%);
  > img { position: absolute; display: block; max-width: none; height: 100%; }
  .login-background-right { left: 49.33625%; top: 0.019%; width: 56.12204%; height: 99.99025%; }
  .login-background-left { left: 0; top: 0; width: 57.04129%; }
  .login-background-configured { left: 0; top: 0; width: 100%; height: 100%; object-fit: cover; object-position: center center; }
}
.login-stage {
  position: relative;
  width: min(2400px, 100%);
  height: 100%;
  margin-inline: auto;
}
.login-header-brand { position: absolute; z-index: 1; left: 32px; top: 24px; margin: 0; display: inline-flex; align-items: center; }
.login-header-logo-frame { display: inline-flex; align-items: center; }
.login-header-logo { display: block; width: 196px; height: 41px; max-width: none; object-fit: contain; object-position: left center; }
.login-header-divider { display: block; width: 1px; height: 17px; background: #272627; flex-shrink: 0; margin-right: 9.053px; }
.login-header-slogan { font-family: 'PingFang SC'; font-size: 18px; font-style: normal; font-weight: 600; line-height: normal; background: linear-gradient(90deg, #353bff 0%, #6944ff 100%); background-clip: text; -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
.login-card {
  position: absolute;
  right: clamp(40px, calc((100vw - 1320px) / 2), 540px);
  top: 50%;
  transform: translateY(-50%);
  box-sizing: border-box;
  width: 469px;
  min-height: 546px;
  padding: 48px;
  border-radius: 20px;
  background: #fff;
  box-shadow: 0 20px 60px rgb(65 89 168 / 14%), 0 4px 16px rgb(65 89 168 / 6%);
}
.login-card-brand { display: flex; width: 68px; justify-content: center; align-items: center; > img { display: block; width: 100%; height: auto; } }
.login-card h1 { margin: 37px 0 8px; color: #1a1a1a; font-family: 'PingFang SC'; font-size: 26px; font-style: normal; font-weight: 600; line-height: 39px; white-space: nowrap; letter-spacing: 0; }
.login-card-subtitle { margin: 0 0 32px; color: #838080; text-align: left; font-family: 'PingFang SC'; font-size: 16px; font-style: normal; font-weight: 400; line-height: normal; }
.login-card :deep(.ant-form-item) { margin-bottom: 20px; }
.login-card :deep(.ant-form-item:nth-last-child(2)) { margin-bottom: 24px; }
.login-card :deep(.ant-form-item-label) { padding: 0 0 12px; line-height: 20px; }
.login-card :deep(.ant-form-item-label > label) { height: 20px; color: #4d4d4d; font-size: 14px; line-height: 20px; font-weight: 400; }
.login-card :deep(.ant-col) { width: 100%; }
.login-card :deep(.console-input.semi-input-wrapper) { box-sizing: border-box; height: 44px; min-height: 44px; border: 1px solid #ebebf5; border-radius: 8px; background: #f9f9f9; padding: 0; }
.login-card :deep(input.semi-input) { padding-inline: 16px !important; font-size: 14px; color: #1a1a1a; }
.login-card :deep(.semi-input::placeholder) { color: #999; }
.login-card :deep(input.semi-input),
.login-card :deep(input.semi-input:focus) { background: transparent !important; }
.login-card :deep(input.semi-input:-webkit-autofill),
.login-card :deep(input.semi-input:-webkit-autofill:hover),
.login-card :deep(input.semi-input:-webkit-autofill:focus) {
  -webkit-box-shadow: 0 0 0 1000px #f9f9f9 inset !important;
  -webkit-text-fill-color: #1a1a1a !important;
  caret-color: #1a1a1a;
}
.login-card :deep(.login-submit) { height: 52px !important; min-height: 52px !important; border: 0 !important; border-radius: 8px !important; margin-top: 8px; background: var(--ui-primary-gradient) !important; color: #fff !important; font-size: 16px !important; font-weight: 500; box-shadow: var(--ui-button-primary-shadow) !important; }
.login-card :deep(.login-submit:disabled) { background: var(--ui-primary-gradient) !important; color: #fff !important; opacity: .4; box-shadow: none !important; }
.login-captcha { display: flex; padding: 0; border: 0; background: transparent; cursor: pointer; img { width: 80px; height: 36px; object-fit: contain; } }
@media (max-width: 1600px) {
}
@media (max-width: 1100px) {
  .login-header-brand { left: 32px; top: 24px; }
  .login-card { right: 32px; }
}
@media (max-width: 800px) {
  .login-stage { display: flex; align-items: center; justify-content: center; padding: 112px 24px 40px; box-sizing: border-box; }
  .login-card { position: relative; top: auto; right: auto; transform: none; width: min(469px, 100%); min-height: 0; padding: 40px; }
  .login-background-canvas { left: 32%; }
}
@media (max-width: 480px) {
  .login-stage { padding-inline: 16px; }
  .login-card { padding: 32px 24px; }
  .login-card h1 { margin-top: 32px; font-size: 22px; line-height: 34px; white-space: normal; }

}

:global(html:has(.login-page)), :global(body:has(.login-page)) {
  overflow: hidden;
  overscroll-behavior: none;
}
@media (max-height: 700px) {
  .login-stage { padding-top: 80px; padding-bottom: 16px; }
  .login-card { min-height: 0; padding: 24px; }
  .login-card h1 { margin: 16px 0; font-size: 22px; line-height: 30px; }
  .login-card :deep(.ant-form-item) { margin-bottom: 12px; }
  .login-card :deep(.ant-form-item-label) { padding-bottom: 6px; }
}
</style>
