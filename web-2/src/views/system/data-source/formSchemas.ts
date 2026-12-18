import type { DictItemOption } from '@/api/backend/api/dictItem'
import type { DataSourceDto } from '@/api/backend/api/systemDataSource'
import type { FormSchema } from '@/components/core/schema-form'

export type DataSourceFormModel = DataSourceDto

/** 字典项 → Select 选项（只取启用项） */
export function dictToOptions(list?: DictItemOption[] | null) {
  return (list || [])
    .filter(item => item.status === 1)
    .sort((a, b) => (a.orderNo ?? 0) - (b.orderNo ?? 0))
    .map(item => ({ label: item.label, value: item.value }))
}

/** 字典项 → value → label 映射（表格列渲染用，不硬编码映射表） */
export function dictToLabelMap(list?: DictItemOption[] | null) {
  const map: Record<string, string> = {}
  for (const item of list || []) {
    if (item.status === 1) {
      map[item.value] = item.label
    }
  }
  return map
}

/**
 * 列表搜索区字段
 * 说明：走 DynamicTable 内置 SchemaForm 搜索区（/system/* 页面统一 4 列网格、16px 间距、
 * 控件高度与控制台其他系统页一致），因此这里只声明需要暴露的查询条件。
 * 类型下拉选项通过 componentProps.request 异步取自字典接口 datasource_type
 * （SchemaForm 对 schemas 是挂载时快照，靠 setProps 后补 options 不会生效）。
 */
export function buildSearchSchemas(
  loadTypeOptions?: () => Promise<{ label: string, value: string }[]>,
  /** 自动查询回调：清空关键字、选择/清空类型后触发一次查询（等价于点「查询」按钮） */
  onAutoSubmit?: () => void,
): FormSchema[] {
  // 同一轮交互里 change/clear 可能同时派发、且 SchemaForm 会把组件事件重复绑定，
  // 用微任务把多次触发合并成一次提交，避免重复请求。
  let pending = false
  const triggerAutoSubmit = () => {
    if (!onAutoSubmit || pending) return
    pending = true
    Promise.resolve().then(() => {
      pending = false
      onAutoSubmit()
    })
  }

  return [
    {
      field: 'keyword',
      label: '编码/名称',
      component: 'Input',
      componentProps: {
        placeholder: '请输入编码或名称',
        allowClear: true,
        // 内容被清空（点 × 或手动删空）后自动刷新列表，普通输入不触发
        onChange: (e: { target?: { value?: string } }) => {
          if (!e?.target?.value) triggerAutoSubmit()
        },
        // 部分版本清除图标只派发 clear 不派发 change，这里兜底
        onClear: () => triggerAutoSubmit(),
      },
    },
    {
      field: 'type',
      label: '类型',
      component: 'Select',
      componentProps: {
        request: loadTypeOptions,
        placeholder: '全部类型',
        allowClear: true,
        // 选择（含清空）类型后立即自动查询
        onChange: () => triggerAutoSubmit(),
      },
    },
  ]
}

/** 新建/编辑数据源表单（类型/读写模式选项来自字典） */
export function buildBaseSchemas(
  typeOptions: { label: string, value: string }[],
  rwModeOptions: { label: string, value: string }[],
): FormSchema[] {
  return [
    {
      field: 'code',
      label: '编码',
      component: 'Input',
      required: true,
      componentProps: {
        placeholder: '唯一编码，字母开头，2~64 位',
      },
    },
    {
      field: 'name',
      label: '名称',
      component: 'Input',
      required: true,
      componentProps: {
        placeholder: '展示名称',
      },
    },
    {
      field: 'type',
      label: '类型',
      component: 'Select',
      required: true,
      componentProps: {
        options: typeOptions,
        placeholder: '请选择类型',
      },
    },
    {
      field: 'jdbcUrl',
      label: 'JDBC 地址',
      component: 'Input',
      required: true,
      componentProps: {
        placeholder: 'jdbc:mysql://host:3306/dbname',
      },
    },
    {
      field: 'username',
      label: '用户',
      component: 'Input',
      required: true,
    },
    {
      field: 'password',
      label: '密码',
      component: 'InputPassword',
      componentProps: {
        // placeholder: '编辑时留空表示不修改',
        autocomplete: 'new-password',
      },
    },
    {
      field: 'accessMode',
      label: '读写模式',
      component: 'Select',
      // 读写模式当前固定为只读：下拉禁用不可改，默认值硬编码 readonly（不随字典顺序漂移）
      defaultValue: 'readonly',
      componentProps: {
        options: rwModeOptions,
        placeholder: '只读',
        disabled: true,
      },
      helpMessage: '当前仅支持只读模式，暂不可修改',
    },
    {
      field: 'poolMax',
      label: '连接池上限',
      component: 'InputNumber',
      defaultValue: 5,
      componentProps: {
        min: 1,
        max: 100,
        precision: 0,
      },
    },
    {
      field: 'enabled',
      label: '启用',
      component: 'Switch',
      defaultValue: true,
    },
    {
      field: 'remark',
      label: '备注',
      component: 'InputTextArea',
      componentProps: {
        rows: 3,
        placeholder: '选填',
        maxlength: 512,
      },
    },
  ]
}
