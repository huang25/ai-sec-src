<template>
  <div>
    <Teleport to="body" :disabled="!isFullscreen">
      <div ref="containerElRef" class="console-data-table" :class="{ 'console-system-table': isSystemPage }">
        <SchemaForm
          v-if="innerPropsRef.search"
          ref="searchFormRef"
          class="console-table-filters bg-white dark:bg-black"
          :class="{ 'console-system-filters': isSystemPage }"
          submit-on-reset
          v-bind="searchFormProps"
          :table-instance="dynamicTableContext"
          @toggle-advanced="(e) => $emit('toggle-advanced', e)"
          @submit="handleSubmit"
        >
          <template v-for="item of getFormSlotKeys" #[replaceFormSlotKey(item)]="data">
            <slot :name="item" v-bind="data || {}" />
          </template>
        </SchemaForm>
        <div class="bg-white dark:bg-black">
          <ToolBar
            v-if="showToolBar"
            :export-file-name="exportFileName"
            :title="headerTitle"
            :title-tooltip="titleTooltip"
            :show-table-setting="showTableSetting && !isSystemPage"
          >
            <template v-for="name of Object.keys($slots)" #[name]="data" :key="name">
              <slot :name="name" v-bind="data || {}" />
            </template>
          </ToolBar>
          <SchemaForm
            ref="editTableFormRef"
            no-style
            :initial-values="editFormModel"
            :show-action-button-group="false"
            :show-advanced-button="false"
            @validate="handleEditFormValidate"
          >
            <Table
              ref="tableRef"
              v-bind="tableProps"
              :columns="innerColumns"
              :data-source="tableData"
              @change="handleTableChange"
            >
              <template v-for="(_, slotName) of $slots" #[slotName]="slotData" :key="slotName">
                <slot :name="slotName" v-bind="slotData" />
              </template>
              <template #bodyCell="slotData">
                <slot name="bodyCell" v-bind="slotData" />
              </template>
            </Table>
          </SchemaForm>
          <FrontPager
            v-if="pager && !(pager.hideOnSinglePage && (pager.total || 0) <= (pager.pageSize || 10))"
            class="console-table-pagination"
            :model-value="pager.current || 1"
            :total="pager.total || 0"
            :size="pager.pageSize || 10"
            :size-options="pager.showSizeChanger === false ? [] : (pager.pageSizeOptions || ['10', '50', '80', '100']).map(Number)"
            :show-total="!!pager.showTotal"
            :disabled="pager.disabled"
            :label="headerTitle || '表格'"
            @change="handlePaginationChange"
          />
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script lang="tsx" setup>
  import { computed, onBeforeMount, useSlots } from 'vue';
  import { useRoute } from 'vue-router';
  import { Table } from 'ant-design-vue';
  import {
    useTableMethods,
    createTableContext,
    useExportData2Excel,
    useTableForm,
    useTableState,
    useColumns,
  } from './hooks';
  import { ToolBar } from './components';
  import { dynamicTableProps, dynamicTableEmits } from './dynamic-table';
  import { SchemaForm, type SchemaFormProps } from '@/components/core/schema-form';
  import FrontPager from '@/components/basic/front-pager/index.vue';

  defineOptions({
    name: 'DynamicTable',
    inheritAttrs: false,
  });

  const props = defineProps(dynamicTableProps);
  const emit = defineEmits(dynamicTableEmits);
  const slots = useSlots();

  // 表格内部状态
  const tableState = useTableState(props);
  const {
    tableRef,
    tableData,
    isFullscreen,
    containerElRef,
    searchFormRef,
    editTableFormRef,
    innerPropsRef,
    getBindValues,
    editFormModel,
    paginationRef,
  } = tableState;
  const pager = computed(() => typeof paginationRef.value === 'object' ? paginationRef.value : false);

  // 表格内部方法
  const tableMethods = useTableMethods({ props, emit, tableState });
  const { fetchData, handleSubmit, handleTableChange, handlePaginationChange, handleEditFormValidate } = tableMethods;

  // 表格列的配置描述
  const { innerColumns } = useColumns({ props, tableState, tableMethods });

  // 搜索表单
  const tableForm = useTableForm({ tableState, tableMethods });
  const { getFormProps, replaceFormSlotKey, getFormSlotKeys } = tableForm;
  const route = useRoute();
  const isSystemPage = computed(() => route.path.startsWith('/system/'));
  const searchFormProps = computed<SchemaFormProps>(() => {
    if (!isSystemPage.value) return getFormProps.value;
    return {
      ...getFormProps.value,
      layout: 'vertical',
      labelWidth: 0,
      colon: false,
      showAdvancedButton: false,
      submitButtonOptions: { ...getFormProps.value.submitButtonOptions, type: 'default' },
      rowProps: { ...getFormProps.value.rowProps, gutter: 0 },
    };
  });

  // 表单导出
  const exportData2ExcelHooks = useExportData2Excel({ props, tableState, tableMethods });

  // 当前组件所有的状态和方法
  const dynamicTableContext = {
    tableProps: props,
    emit,
    innerColumns,
    ...tableState,
    ...tableForm,
    ...tableMethods,
    ...exportData2ExcelHooks,
  };

  // 创建表格上下文
  createTableContext(dynamicTableContext);

  defineExpose(dynamicTableContext);

  const tableProps = computed<Recordable>(() => {
    const { getExpandOption } = tableMethods;
    const values = getBindValues.value;
    const columnsWidth = innerColumns.value.reduce((sum, column) => sum + Number(column.width || 180), 0);
    const selectionWidth = values.rowSelection ? Number(values.rowSelection.columnWidth) || 48 : 0;
    const expandWidth = slots.expandedRowRender || values.expandedRowRender ? 48 : 0;
    const minimumWidth = columnsWidth + selectionWidth + expandWidth;
    return {
      ...values,
      ...getExpandOption.value,
      scroll: { ...values.scroll, x: values.scroll?.x === 'max-content' ? 'max-content' : Math.max(Number(values.scroll?.x) || 0, minimumWidth) },
      // 仅保留 Ant Table 的数据分页能力，页码控件统一由 FrontPager/Semi 渲染。
      pagination: pager.value ? { ...pager.value, position: ['none'] } : false,
    };
  });

  onBeforeMount(() => {
    if (props.immediate) {
      fetchData();
    }
  });
</script>

<style lang="less" scoped>
  :deep(.ant-table-wrapper) {
    padding: 0 6px 6px;

    .ant-table {
      .ant-table-title {
        display: flex;
      }

      .ant-image:hover {
        cursor: zoom-in;
      }
    }
  }

  .actions > * {
    margin-right: 10px;
  }
</style>
