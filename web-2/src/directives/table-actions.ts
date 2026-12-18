import type { ObjectDirective } from 'vue';

interface Controller { refresh: () => void; destroy: () => void }
const controllers = new WeakMap<HTMLTableElement, Controller>();
const groups = '.review-row-actions, .doc-row-actions, .pi-action-row-tools, .row-actions';

/** 只给明确声明的操作表格增加样式标记，不移动 Vue 管理的节点或绑定点击事件。 */
export function bindTableActions(table: HTMLTableElement): Controller {
  let frame = 0;
  let host: HTMLElement | null = null;
  let disposed = false;
  const resize = new ResizeObserver(() => schedule());
  const mutations = new MutationObserver(() => schedule());

  function scrollHost(): HTMLElement | null {
    for (let el = table.parentElement; el && el !== document.body; el = el.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(el).overflowX)) return el;
    }
    return null;
  }
  function updateShadow() {
    table.classList.toggle('has-console-actions-shadow', !!host && host.scrollWidth - host.clientWidth - host.scrollLeft > 1);
  }
  function refresh() {
    frame = 0;
    if (disposed || !table.isConnected) return;
    const head = table.tHead?.rows.item((table.tHead?.rows.length || 1) - 1);
    const index = head ? head.cells.length - 1 : -1;
    if (!head || !/^(操作|详情)$/.test(head.cells[index]?.textContent?.trim() || '')) return;
    table.classList.add('console-actions-table');
    head.cells[index].classList.add('console-actions-cell');
    for (const body of Array.from(table.tBodies)) {
      for (const row of Array.from(body.rows)) {
        // 空状态、展开详情等跨列内容不属于操作列。
        const cell = row.cells.item(index);
        if (row.cells.length !== head.cells.length || !cell || cell.colSpan !== 1) continue;
        cell.classList.add('console-actions-cell');
        for (const old of cell.querySelectorAll<HTMLElement>('.console-action-button')) {
          old.classList.remove('console-action-button');
          old.removeAttribute('data-action-divider');
        }
        const controls = Array.from(cell.querySelectorAll<HTMLElement>('button, a[href], a.ay-link')).filter(el =>
          el.closest('table') === table && !el.closest('[role="menu"], .ant-dropdown') && el.getClientRects().length > 0,
        );
        const actionGroups = new Map<HTMLElement, HTMLElement[]>();
        controls.forEach((el, i) => {
          el.classList.add('console-action-button');
          const group = el.closest<HTMLElement>(groups);
          if (group) {
            group.classList.add('console-action-group');
            const buttons = actionGroups.get(group) || [];
            buttons.push(el);
            actionGroups.set(group, buttons);
          } else if (i % 3) {
            el.setAttribute('data-action-divider', 'true');
          }
        });
        for (const [group, buttons] of actionGroups) {
          const widths = buttons.map(button => button.getBoundingClientRect().width);
          let columns = Math.min(3, buttons.length);
          // 最多三列；操作列不足以容纳长文案时再缩减，避免按钮越界。
          while (columns > 1) {
            const tracks = Array.from({ length: columns }, () => 0);
            widths.forEach((width, i) => tracks[i % columns] = Math.max(tracks[i % columns], width));
            if (tracks.reduce((sum, width) => sum + width, (columns - 1) * 16) <= group.clientWidth + 1) break;
            columns--;
          }
          group.setAttribute('data-action-columns', String(columns));
          buttons.forEach((button, i) => {
            if (i % columns) button.setAttribute('data-action-divider', 'true');
          });
        }
      }
    }
    const next = scrollHost();
    if (next !== host) {
      if (host) { host.removeEventListener('scroll', updateShadow); resize.unobserve(host); }
      host = next;
      if (host) { host.addEventListener('scroll', updateShadow, { passive: true }); resize.observe(host); }
    }
    updateShadow();
  }
  function schedule() {
    if (!frame && !disposed) frame = requestAnimationFrame(refresh);
  }
  resize.observe(table);
  mutations.observe(table, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'hidden', 'disabled'] });
  schedule();
  return {
    refresh: schedule,
    destroy() {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
      host?.removeEventListener('scroll', updateShadow);
    },
  };
}

export const tableActions: ObjectDirective<HTMLTableElement> = {
  mounted(el) { controllers.set(el, bindTableActions(el)); },
  updated(el) { controllers.get(el)?.refresh(); },
  beforeUnmount(el) { controllers.get(el)?.destroy(); controllers.delete(el); },
};
