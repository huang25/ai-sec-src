<script setup lang="ts">
  import { ref, computed } from 'vue';
  import { cloneDeep } from 'lodash-es';
  import type { DataNode } from 'ant-design-vue/es/tree';
  import Api from '@/api/';
  import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue';

  defineOptions({
    name: 'DeptTree',
  });
  const emit = defineEmits(['select', 'init']);
  const searchValue = ref('');
  const originDeptTree = ref<API.DeptEntity[]>([]);
  const expandedKeys = ref<number[]>([]);
  const autoExpandParent = ref(true);
  const spinning = ref(true);
  const rootDeptIds = computed(() => new Set(originDeptTree.value.map(node => node.id)));

  const deptTree = computed(() => {
    return filterDeptByKeyword(
      cloneDeep(originDeptTree.value),
      searchValue.value,
    ) as unknown as DataNode[];
  });

  const filterDeptByKeyword = (treeData: API.DeptEntity[], keyword = '') => {
    return treeData.filter((item) => {
      if (item.children?.length) {
        item.children = filterDeptByKeyword(item.children, keyword);
        if (item.children.length) {
          return true;
        }
      }
      return item.name?.includes(keyword);
    });
  };
  /**
   * 获取部门列表
   */
  const fetchDeptList = async () => {
    spinning.value = true;
    originDeptTree.value = await Api.systemDept
      .deptList({})
      .finally(() => (spinning.value = false));
    expandedKeys.value = [...expandedKeys.value, ...originDeptTree.value.map((n) => Number(n.id))];
    emit('init', originDeptTree.value);
  };

  /**
   * 点击部门
   */
  const onTreeSelect = (selectedKeys: number[]) => {
    emit('select', selectedKeys[0]);
  };

  const getAllKeys = (treeData: any[], defaultKeys = []) => {
    return treeData.reduce((prev, curr: API.DeptEntity) => {
      prev.push(curr.id);
      if (curr.children?.length) {
        getAllKeys(curr.children, prev);
      }
      return prev;
    }, defaultKeys);
  };

  /** 展开全部 */
  const expandAll = () => {
    expandedKeys.value = getAllKeys(deptTree.value);
  };

  const onExpand = (keys: number[]) => {
    expandedKeys.value = keys;
    autoExpandParent.value = false;
  };

  fetchDeptList();
</script>

<template>
  <div :style="{ '--border': 1 }" class="header">
    <div class="title">组织架构</div>
    <a-dropdown>
      <Icon icon="ant-design:more-outlined" size="20" class="flex-shrink-0" />
      <template #overlay>
        <a-menu>
          <a-menu-item @click="expandAll"> 展开全部 </a-menu-item>
          <a-menu-item @click="expandedKeys = []"> 折叠全部 </a-menu-item>
        </a-menu>
      </template>
    </a-dropdown>
  </div>
  <ConsoleSearch
    v-model="searchValue"
    class="department-search"
    placeholder="搜索部门"
    aria-label="搜索组织架构部门"
    clearable
  />
  <a-spin :spinning="spinning">
    <a-tree
      v-model:expandedKeys="expandedKeys"
      class="min-h-1xl department-tree"
      :auto-expand-parent="autoExpandParent"
      :tree-data="deptTree"
      :field-names="{ key: 'id', title: 'name' }"
      @select="onTreeSelect"
      @expand="onExpand"
    >
      <template #title="{ name, id }">
        <span :class="{ 'department-root-name': rootDeptIds.has(id) }">{{ name }}</span>
      </template>
    </a-tree>
  </a-spin>
</template>

<style lang="less" scoped>
  .department-root-name { font-weight: 600; }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
    padding-bottom: 10px;
    border-bottom: 1px solid #eee;
  }

  .department-search {
    width: 100%;
    min-width: 0;
    margin-bottom: 12px;
  }

  .title {
    margin-right: 6px;
    font-size: 16px;
    font-weight: 600;
    white-space: nowrap;
  }
</style>
