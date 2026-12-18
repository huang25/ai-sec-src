import type { ThemeConfig } from 'ant-design-vue/es/config-provider/context';

export const figmaAccent = '#4a53f8';
export const figmaSuccess = '#2AC8A0';
export const figmaWarning = '#FFAB00';
export const figmaDanger = '#FF6048';

export const figmaTheme: ThemeConfig = {
  token: {
    colorPrimary: figmaAccent,
    colorInfo: figmaAccent,
    colorSuccess: figmaSuccess,
    colorSuccessText: figmaSuccess,
    colorWarning: figmaWarning,
    colorWarningText: figmaWarning,
    colorError: figmaDanger,
    colorErrorText: figmaDanger,
    fontFamily: "'PingFang SC', 'Microsoft YaHei', sans-serif",
    fontSize: 14,
    fontSizeSM: 12,
    fontSizeLG: 16,
    fontSizeXL: 18,
    fontSizeHeading1: 32,
    fontSizeHeading2: 28,
    fontSizeHeading3: 18,
    fontSizeHeading4: 18,
    fontSizeHeading5: 16,
    controlHeight: 38,
    controlHeightSM: 30,
    controlHeightLG: 44,
    borderRadius: 6,
    borderRadiusLG: 12,
    padding: 16,
    paddingSM: 12,
    paddingLG: 24,
    margin: 16,
  },
  components: {
    Button: { controlOutline: 'transparent', controlTmpOutline: 'transparent' },
    Card: { borderRadiusLG: 12 },
    Modal: { borderRadiusLG: 16, fontSizeHeading5: 18 },
    Drawer: { fontSizeLG: 18 },
    Table: { borderRadiusLG: 8, fontSize: 14, padding: 16, paddingSM: 14, paddingXS: 12 },
  },
};

export const figmaLightTheme: ThemeConfig = {
  token: {
    colorText: '#1a1a1a',
    colorTextSecondary: '#4d4d4d',
    colorTextHeading: '#1a1a1a',
    colorTextQuaternary: '#999999',
    colorTextPlaceholder: '#999999',
    colorTextDisabled: '#999999',
    colorIcon: '#838080',
    colorIconHover: '#4d4d4d',
    colorLink: figmaAccent,
    colorTextTertiary: '#838080',
    colorBorder: '#e9e9f0',
    colorBorderSecondary: '#e9e9f0',
    colorBgLayout: '#f7f7fc',
  },
  components: {
    Table: {
      colorFillAlter: '#f6f7fb',
      colorFillContent: '#f9f9fc',
      colorTextHeading: '#4d4d4d',
    },
  },
};
