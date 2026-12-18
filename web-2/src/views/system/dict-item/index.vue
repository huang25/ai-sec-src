<template>
  <div>
    <a-button type="text" class="dict-item-back" @click="goBack">
      <ArrowLeftOutlined /> 返回字典管理
    </a-button>
    <DynamicTable
      row-key="id"
      header-title="字典项管理"
      :data-request="Api.systemDictItem.dictItemList"
      :columns="columns"
      bordered
      :immediate="false"
      size="small"
      :search-params="{ typeId }"
    >
      <template #toolbar>
        <a-button
          type="primary"
          :disabled="!$auth('system:dict-item:create')"
          @click="openMenuModal({})"
        >
          <span aria-hidden="true" class="console-create-plus">+</span>新增
        </a-button>
      </template>
    </DynamicTable>
  </div>
</template>

<script lang="ts" setup>
  import { ref, onBeforeMount } from 'vue';
  import { useRoute, useRouter } from 'vue-router';
  import { ArrowLeftOutlined } from '@ant-design/icons-vue';
  import {
    baseColumns,
    searchFormSchemas,
    type TableListItem,
    type TableColumnItem,
  } from './columns';
  import { baseSchemas } from './formSchemas';
  import { useTable } from '@/components/core/dynamic-table';
  import { useFormModal } from '@/hooks/useModal/';
  import Api from '@/api/';
  import { useTabsViewStore } from '@/store/modules/tabsView';

  defineOptions({
    name: 'SystemDictItem',
  });

  const tabsViewStore = useTabsViewStore();
  const route = useRoute();
  const router = useRouter();
  const typeId = ref(Number(route.params.id));
  let dictTypeList: LabelValueOptions = [];

  const [DynamicTable, dynamicTableInstance] = useTable({
    formProps: {
      schemas: searchFormSchemas,
      initialValues: { typeId: typeId.value },
      onReset(model) {
        if (Number.isInteger(model?.typeId)) {
          typeId.value = model.typeId;
        }
      },
    },
  });

  const [showModal] = useFormModal();

  onBeforeMount(async () => {
    const data = await Api.systemDictType.dictTypeGetAll();
    dictTypeList = data.map((n) => ({ label: n.name, value: n.id, code: n.code }));

    const targetDict = data.find((n) => n.id === typeId.value);
    tabsViewStore.updateTabTitle(`${route.meta.title}(${targetDict?.name})`);
    // 动态更新搜索表单项
    dynamicTableInstance?.getSearchFormRef()?.updateSchema?.([
      {
        field: 'typeId',
        componentProps: {
          options: dictTypeList,
          onChange(value) {
            typeId.value = value;
          },
        },
      },
    ]);
    dynamicTableInstance?.reload();
  });

  /**
   * @description 打开新增/编辑弹窗
   */
  const openMenuModal = async (record: Partial<TableListItem>) => {
    const [formRef] = await showModal({
      modalProps: {
        title: `${record.id ? '编辑' : '新增'}字典项`,
        width: '50%',
        onFinish: async (values) => {
          console.log('新增/编辑字典', values);
          if (record.id) {
            await Api.systemDictItem.dictItemUpdate({ id: record.id }, values);
          } else {
            await Api.systemDictItem.dictItemCreate(values);
          }

          dynamicTableInstance?.reload();
        },
      },
      formProps: {
        labelWidth: 120,
        schemas: baseSchemas,
      },
    });

    formRef?.updateSchema({
      field: 'typeId',
      componentProps: {
        options: dictTypeList,
        disabled: true,
      },
    });

    formRef?.setFieldsValue({
      typeId: typeId.value,
      ...record,
    });
  };
  const delRowConfirm = async (record: TableListItem) => {
    await Api.systemDictItem.dictItemDelete({ id: record.id });
    dynamicTableInstance?.reload();
  };

  /** 返回字典管理列表 */
  const goBack = () => router.push('/system/dict-type');

  const columns: TableColumnItem[] = [
    ...baseColumns,
    {
      title: '操作',
      width: 130,
      dataIndex: 'ACTION',
      hideInSearch: true,
      fixed: 'right',
      actions: ({ record }) => [
        {
          label: '编辑',
          auth: {
            perm: 'system:dict-item:update',
            effect: 'disable',
          },
          onClick: () => openMenuModal(record),
        },
        {
          label: '删除',
          auth: 'system:dict-item:delete',
          popConfirm: {
            title: '你确定要删除吗？',
            placement: 'left',
            onConfirm: () => delRowConfirm(record),
          },
        },
      ],
    },
  ];
</script>

<style lang="less" scoped>
/** 返回入口：与其他详情页保持一致的观感（无边框、左箭头、次级文字色） */
.dict-item-back {
  /* 文字起点与下方查询框左对齐，箭头单独凸出到左侧 */
  margin: -8px 0 16px -30px;
  padding-inline: 8px;
  color: var(--ui-secondary, #4d4d4d);

  &:hover {
    color: var(--ui-accent, #4a53f8);
  }
}
</style>
