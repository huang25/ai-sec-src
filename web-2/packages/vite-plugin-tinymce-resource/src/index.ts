import { cp, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import type { Plugin, PluginOption } from 'vite';

const require = createRequire(import.meta.url);

const tinymceDir = dirname(require.resolve('tinymce'));
let outDir: string;
let base: string;

type Options = {
  /** Public Dir  */
  baseUrl: string;
  /**
   * 要复制的目标文件夹
   * @default: ['skins/content/default', 'skins/ui/oxide', 'skins/ui/oxide-dark']
   **/
  destDir?: string | string[];
};

const defaultDestDir = ['skins/content/default', 'skins/ui/oxide', 'skins/ui/oxide-dark'] as const;

export default (options: Options): PluginOption => {
  const { baseUrl, destDir = defaultDestDir } = options;

  // dev 场景：皮肤 CSS 由中间件从 tinymce 包直接响应，不依赖也不触碰 dist 产物
  // （apply: 'serve' 使本插件仅在 vite dev 时注册，避免 dev 下误跑 build 复制逻辑）
  const servePlugin: Plugin = {
    name: 'vite-plugin-tinymce-resource:serve',
    apply: 'serve' as const,
    configResolved(config) {
      base = config.base;
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const urlPrefix = `${base}/${baseUrl}`.replace(/\/{2,}/, '/');
        if (!req.url?.startsWith(urlPrefix)) {
          return next();
        }
        try {
          const url = resolve(tinymceDir, req.url.replace(urlPrefix, ''));
          const content = await readFile(url);
          // console.log('req.url', req.url);
          res.setHeader('Content-Type', 'text/css');
          res.end(content);
        } catch (error) {
          console.error(error);
          res.statusCode = 500;
          res.end(error.toString());
        }
      });
    },
  };

  // build 场景：复制皮肤资源到 outDir/tinymce-resource
  // （串行执行 + 失败重试一次，避免并发覆盖时 fs.cp 内部 unlink 触发 ENOENT 竞态）
  const buildPlugin: Plugin = {
    name: 'vite-plugin-tinymce-resource:build',
    apply: 'build' as const,
    configResolved(config) {
      outDir = config.build.outDir;
    },
    async closeBundle() {
      for (const dir of Array<string>().concat(destDir)) {
        const sourceDir = resolve(tinymceDir, dir);
        const destinationDir = resolve(outDir, `./${baseUrl}`, dir);
        try {
          await cp(sourceDir, destinationDir, { recursive: true, force: true });
        } catch {
          try {
            await cp(sourceDir, destinationDir, { recursive: true, force: true });
          } catch (error) {
            console.error('[@admin-pkg/vite-plugin-tinymce-resource]: ', error);
          }
        }
      }
    },
  };

  return [servePlugin, buildPlugin];
};
