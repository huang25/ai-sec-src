import { computed, ref, type Ref } from 'vue';
import { debounce, isBoolean, isString } from 'lodash-es';
import { useMutationObserver, useResizeObserver } from '@vueuse/core';
import type { DynamicTableProps } from '../dynamic-table';

type UseScrollParams = {
  props: DynamicTableProps;
  containerElRef: Ref<HTMLDivElement | null>;
};

export type UseScrollType = ReturnType<typeof useScroll>;

// 传入的元素是否有position属性（元素可能已被卸载/查询不到）
const hasPosition = (divElement: HTMLDivElement | null) => {
  return divElement instanceof HTMLDivElement && divElement.style.position !== '';
};

// 获取元素到顶部距离-通用方法
export const getPositionTop = (node: HTMLElement, stopElement?: HTMLDivElement) => {
  let top = node.offsetTop;
  let parent = node.offsetParent as HTMLElement;

  while (parent != null && (!stopElement || parent !== stopElement)) {
    top += parent.offsetTop;
    parent = parent.offsetParent as HTMLElement;
  }
  return top; // 所有的父元素top和
};

export const useScroll = ({ props, containerElRef }: UseScrollParams) => {
  const scrollY = ref<number>();

  const scroll = computed(() => {
    return {
      y: scrollY.value,
      ...props.scroll,
    };
  });

  const getScrollY = debounce(() => {
    // 组件已被 keep-alive 缓存或卸载时（isConnected=false），不要继续计算，
    // 否则切换 tab 后 document 级 ResizeObserver 仍会回调到已脱离文档的实例
    if (!props.autoHeight || !containerElRef.value || !containerElRef.value.isConnected) return;
    let paginationHeight = 0;
    const paginationEl = containerElRef.value.querySelector<HTMLDivElement>('.console-table-pagination');
    if (paginationEl) {
      const { offsetHeight } = paginationEl;
      const { marginTop, marginBottom } = getComputedStyle(paginationEl);
      paginationHeight = offsetHeight + parseInt(marginTop) + parseInt(marginBottom);
    }
    const bodyEl =
      containerElRef.value.querySelector<HTMLDivElement>('.ant-table-body') ||
      containerElRef.value.querySelector<HTMLDivElement>('.ant-table-tbody');
    if (bodyEl) {
      let rootElHeight = document.documentElement.offsetHeight;
      let posTopHeight = getPositionTop(bodyEl as HTMLDivElement);
      if (!isBoolean(props.autoHeight) && isString(props.autoHeight)) {
        // 目标容器可能已被路由切换卸载（如从「登录日志」切到「服务监控」），此时跳过定位
        const el = document.querySelector<HTMLDivElement>(props.autoHeight);
        if (el) {
          if (!hasPosition(el)) {
            el.style.position = 'relative';
          }

          const elHeight = el.offsetHeight;
          // 容器还没完成布局（例如切页动画期间 height:80% 的参照高度为 0）时先不计算，
          // 否则会写入负的 scrollY，表格高度被压成 0，看起来就是内容区空白
          if (elHeight <= 0) return;

          rootElHeight = elHeight;
          posTopHeight = getPositionTop(bodyEl as HTMLDivElement, el);
        }
      }
      const scrollbarHeight = bodyEl.offsetHeight - bodyEl.clientHeight;
      // 兜底一个最小可视高度，避免极端布局下算出负数把表格压没
      const y = Math.max(120, rootElHeight - posTopHeight - scrollbarHeight - paginationHeight - 8);
      scrollY.value = y;
      // console.log('innerScroll.value', rootElHeight, posTopHeight, paginationHeight, y);
    }
  }, 20);

  useMutationObserver(containerElRef, getScrollY, {
    childList: true,
    subtree: true,
  });

  useResizeObserver(document.documentElement, getScrollY);

  return {
    scroll,
  };
};
