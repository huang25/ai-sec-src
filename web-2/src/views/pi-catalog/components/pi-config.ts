/**
 * config JSON 的表单字段描述。
 *
 * 只描述「常用字段」，未列出的键不会被表单改动，切到 JSON 模式仍可编辑；
 * 这样后端新增字段时前端不必同步改版本。
 */
export type PiConfigFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'select'
  | 'switch'
  | 'keyValue'
  | 'lines';

export interface PiConfigFieldOption {
  label: string;
  value: string;
}

export interface PiConfigField {
  /** config 里的键名 */
  key: string;
  label: string;
  type: PiConfigFieldType;
  required?: boolean;
  placeholder?: string;
  /** 字段下方的灰色说明 */
  help?: string;
  options?: PiConfigFieldOption[];
  min?: number;
  max?: number;
  step?: number;
  rows?: number;
  /** 双列布局下占几列，键值对/长文本建议跨满整行 */
  span?: 1 | 2;
  /** 按当前配置决定显隐；隐藏只影响展示，不清空已有值 */
  visibleWhen?: (config: Record<string, unknown>) => boolean;
}

/**
 * 收集配置里缺失的必填字段。
 *
 * 表单模式只负责把值写回 JSON，必填与否由字段描述决定；
 * 返回「字段 key → 中文提示」，由编辑器把提示显示在对应输入框下方。
 */
export function collectPiConfigFieldErrors(
  config: Record<string, unknown>,
  fields: readonly PiConfigField[],
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    if (!field.required) continue;
    if (field.visibleWhen && !field.visibleWhen(config)) continue;
    const value = config[field.key];
    const empty = value === undefined
      || value === null
      || (typeof value === 'string' && value.trim() === '');
    if (empty) errors[field.key] = `请填写${field.label}`;
  }
  return errors;
}
