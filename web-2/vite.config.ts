import type { ConfigEnv, UserConfig } from 'vite'
import { existsSync, readFileSync } from 'node:fs'
import https from 'node:https'
import { resolve } from 'node:path'
import Http2Proxy from '@admin-pkg/vite-plugin-http2-proxy'
import mockServerPlugin from '@admin-pkg/vite-plugin-msw/vite'
import TinymceResourcePlugin from '@admin-pkg/vite-plugin-tinymce-resource'
import vue from '@vitejs/plugin-vue'
import vueJsx from '@vitejs/plugin-vue-jsx'
import dayjs from 'dayjs'
import Unocss from 'unocss/vite'
import { AntDesignVueResolver } from 'unplugin-vue-components/resolvers'
import Components from 'unplugin-vue-components/vite'
import { loadEnv } from 'vite'
import checker from 'vite-plugin-checker'
import mkcert from 'vite-plugin-mkcert'
import { createSvgIconsPlugin } from 'vite-plugin-svg-icons'
import VueDevTools from 'vite-plugin-vue-devtools'
import pkg from './package.json'

const CWD = process.cwd()

// 环境变量
// const BASE_ENV_CONFIG = loadEnv('', CWD);
// const DEV_ENV_CONFIG = loadEnv('development', CWD);
// const PROD_ENV_CONFIG = loadEnv('production', CWD);

const __APP_INFO__ = {
  pkg,
  lastBuildTime: dayjs().format('YYYY-MM-DD HH:mm:ss'),
}

/**
 * https://vitejs.dev/config/
 */
export default ({ command, mode }: ConfigEnv): UserConfig => {
  // 环境变量
  const envs = loadEnv(mode, CWD)
  const { VITE_BASE_URL, VITE_DROP_CONSOLE, VITE_MOCK_IN_PROD } = envs

  // API 后端代理目标：默认本地 nest-admin(7001)；
  // 连服务器环境时将 VITE_PROXY_TARGET 设置为该环境的统一入口。
  // （优先级：进程环境变量 > .env.development.local > 默认本地）
  const proxyTarget = process.env.VITE_PROXY_TARGET || envs.VITE_PROXY_TARGET || 'http://127.0.0.1:7001'

  const isDev = command === 'serve'
  const isBuild = command === 'build'

  // localhost 的 HTTP 支持 Service Worker，默认无需证书即可启动 MSW。
  // 需要 HTTPS 时设置 VITE_DEV_HTTPS=true，并确保浏览器信任开发证书。
  const useHttps = isDev && (process.env.VITE_DEV_HTTPS || envs.VITE_DEV_HTTPS) === 'true'
  // 优先使用已有证书，避免 mkcert 在启动时下载二进制。
  const localKeyPath = resolve(CWD, 'certs/dev.pem')
  const localCertPath = resolve(CWD, 'certs/cert.pem')
  const useLocalCert = useHttps && existsSync(localKeyPath) && existsSync(localCertPath)
  const localHttps = useLocalCert
    ? { key: readFileSync(localKeyPath), cert: readFileSync(localCertPath) }
    : undefined

  return {
    base: VITE_BASE_URL,
    define: {
      __APP_INFO__: JSON.stringify(__APP_INFO__),
    },
    resolve: {
      alias: [
        {
          find: '@',
          replacement: resolve(__dirname, './src'),
        },
      ],
    },
    plugins: [
      vue(),
      VueDevTools(),
      Unocss(),
      vueJsx({
        // options are passed on to @vue/babel-plugin-jsx
      }),
      // 仅在显式开启 HTTPS 且没有本地证书时加载 mkcert。
      ...(useHttps && !useLocalCert ? [mkcert()] : []),
      // 开启 http2 代理
      Http2Proxy(),
      mockServerPlugin({ build: isBuild && VITE_MOCK_IN_PROD === 'true' }),
      TinymceResourcePlugin({ baseUrl: '/tinymce-resource/' }),
      createSvgIconsPlugin({
        // Specify the icon folder to be cached
        iconDirs: [resolve(CWD, 'src/assets/icons')],
        // Specify symbolId format
        symbolId: 'svg-icon-[dir]-[name]',
      }),
      Components({
        dts: 'types/components.d.ts',
        types: [
          {
            from: './src/components/basic/button/',
            names: ['AButton'],
          },
          {
            from: 'vue-router',
            names: ['RouterLink', 'RouterView'],
          },
        ],
        resolvers: [
          AntDesignVueResolver({
            importStyle: false, // css in js
            exclude: ['Button'],
          }),
        ],
      }),
    ],
    css: {
      preprocessorOptions: {
        less: {
          javascriptEnabled: true,
          modifyVars: {},
          // additionalData: `
          //   @import '@/styles/variables.less';
          // `,
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 8089,
      open: true,
      ...(localHttps ? { https: localHttps } : {}),
      proxy: {
        '^/api': {
          target: proxyTarget,
          secure: false,
          agent: new https.Agent(),
          changeOrigin: true,
          // 批量导入 PDF 需上传/渲染多页，必须大于后端 @Timeout 与前端 request 的耗时
          timeout: 180000,
          // 后端设置了全局前缀 api（app.config.ts 的 GLOBAL_PREFIX），
          // 路由本身就是 /api/xxx，所以这里**不能**再剥掉 /api，
          // 否则后端收到 /xxx 会 404
        },
        // 静态文件：后端 useStaticAssets 把 public 挂在根路径，/upload/xxx 直接可访问
        // 必须保留 /upload 前缀（不能 rewrite 掉），否则 http2-proxy 会请求 /2026-xx-xx/... 导致 404
        '^/upload': {
          target: proxyTarget,
          changeOrigin: true,
        },
      },
      // 提前转换和缓存文件以进行预热。可以在服务器启动时提高初始页面加载速度，并防止转换瀑布。
      warmup: {
        // 请注意，只应该预热频繁使用的文件，以免在启动时过载 Vite 开发服务器
        // 可以通过运行 npx vite --debug transform 并检查日志来找到频繁使用的文件
        clientFiles: ['./index.html', './src/{components,api}/*'],
      },
    },
    optimizeDeps: {
      include: [
        'lodash-es',
        'ant-design-vue/es/locale/zh_CN',
        'ant-design-vue/es/locale/en_US',
        // Office 在线预览按需加载；预构建可处理其 CommonJS 依赖
        'docx-preview',
        'pptx-preview',
        'xlsx',
      ],
    },
    esbuild: {
      pure: VITE_DROP_CONSOLE === 'true' ? ['console.log'] : [],
      drop: VITE_DROP_CONSOLE === 'true' ? ['debugger'] : [],
      supported: {
        // https://github.com/vitejs/vite/pull/8665
        'top-level-await': true,
      },
    },
    build: {
      minify: 'esbuild',
      cssTarget: 'chrome108',
      chunkSizeWarningLimit: 2000,
      rollupOptions: {
        output: {
          // minifyInternalExports: false,
        },
        onwarn(warning, rollupWarn) {
          // ignore circular dependency warning
          if (
            warning.code === 'CYCLIC_CROSS_CHUNK_REEXPORT'
            && warning.exporter?.includes('src/api/')
          ) {
            return
          }
          rollupWarn(warning)
        },
      },
    },
  }
}
