import { addCollection } from '@iconify/vue';
import collection from './icons.json';

// 两个概览页面共用同一份离线彩色图标资源。
addCollection(collection);

export const cmsIcons = Object.fromEntries(
  Object.keys(collection.icons).map(name => [name, `${collection.prefix}:${name}`]),
) as Record<keyof typeof collection.icons, string>;
