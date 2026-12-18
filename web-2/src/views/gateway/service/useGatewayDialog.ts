import { nextTick, onBeforeUnmount, onMounted, watch } from 'vue';

const openDialogs: symbol[] = [];
let previousOverflow = '';

/** Native prototype dialogs need the same scroll and keyboard behavior as Ant modals. */
export function useGatewayDialog(
  isOpen: () => boolean,
  close: () => void,
  titleId: string,
  isBusy: () => boolean = () => false,
) {
  const token = Symbol(titleId);
  let disposed = false;
  let previousFocus: HTMLElement | null = null;
  const element = () => document.querySelector<HTMLElement>(`[aria-labelledby="${titleId}"]`);
  const release = () => {
    const index = openDialogs.indexOf(token);
    if (index < 0) return;
    const wasTop = index === openDialogs.length - 1;
    openDialogs.splice(index, 1);
    if (!openDialogs.length) document.body.style.overflow = previousOverflow;
    if (wasTop) previousFocus?.focus();
  };
  watch(isOpen, async (open) => {
    if (!open) { release(); return; }
    previousFocus = document.activeElement as HTMLElement | null;
    if (!openDialogs.length) previousOverflow = document.body.style.overflow;
    openDialogs.push(token);
    document.body.style.overflow = 'hidden';
    await nextTick();
    if (!disposed && isOpen()) element()?.querySelector<HTMLElement>('button:not(:disabled), input, select, textarea')?.focus();
  });
  const onKeydown = (event: KeyboardEvent) => {
    if (!isOpen() || openDialogs.at(-1) !== token) return;
    if (event.key === 'Escape' && !isBusy()) { event.preventDefault(); close(); }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(element()?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]') ?? []);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first) { event.preventDefault(); return; }
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  onMounted(() => document.addEventListener('keydown', onKeydown));
  onBeforeUnmount(() => { disposed = true; document.removeEventListener('keydown', onKeydown); release(); });
}
