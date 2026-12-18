<script setup lang="ts">
  import { computed } from 'vue';
  import { configProviderProps } from 'ant-design-vue/es/config-provider/context';
  import { merge } from 'lodash-es';
  import { ConfigProvider } from 'ant-design-vue';
  import { useLocale } from '@/locales/useLocale';
  import { useLayoutSettingStore } from '@/store/modules/layoutSetting';
  import { figmaAccent, figmaLightTheme, figmaTheme } from '@/styles/figma-theme';

  defineOptions({
    name: 'ProConfigProvider',
  });

  const props = defineProps(configProviderProps());

  const layoutSetting = useLayoutSettingStore();
  const { getAntdLocale } = useLocale();

  const theme = computed(() => {
    const lightTheme = layoutSetting.getNavTheme === 'realDark' ? undefined : figmaLightTheme;
    const themeConfig = merge({}, figmaTheme, lightTheme, layoutSetting.themeConfig);
    // 旧版本保存在本地的默认色随视觉规范更新，继续应用用户选择的其他主题色。
    if (themeConfig.token?.colorPrimary === '#1366ec') {
      themeConfig.token.colorPrimary = figmaAccent;
    }
    // 颜色与字号由全局视觉规范统一，避免旧缓存主题恢复历史文字色和字号。
    const normalized = merge({}, themeConfig, props.theme);
    normalized.token = merge({}, normalized.token, {
      colorPrimary: figmaTheme.token?.colorPrimary,
      colorInfo: figmaTheme.token?.colorInfo,
      colorSuccess: figmaTheme.token?.colorSuccess,
      colorWarning: figmaTheme.token?.colorWarning,
      colorError: figmaTheme.token?.colorError,
      fontSize: 14, fontSizeSM: 12, fontSizeLG: 16, fontSizeXL: 18,
      fontSizeHeading1: 32, fontSizeHeading2: 28,
      fontSizeHeading3: 18, fontSizeHeading4: 18, fontSizeHeading5: 16,
      ...(lightTheme ? {
        colorText: '#1a1a1a', colorTextHeading: '#1a1a1a', colorTextSecondary: '#4d4d4d',
        colorTextTertiary: '#838080', colorTextQuaternary: '#999999',
        colorTextPlaceholder: '#999999', colorTextDisabled: '#999999',
      } : {}),
    });
    return normalized;
  });
</script>

<template>
  <ConfigProvider v-bind="$props" :locale="getAntdLocale" :theme="theme">
    <slot />
  </ConfigProvider>
</template>
