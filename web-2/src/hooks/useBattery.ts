import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';

export type Battery = {
  charging: boolean;
  chargingTime: number;
  dischargingTime: number;
  /** 电量百分比，范围为 0 至 100。 */
  level: number;
};

type BatteryManager = Battery & EventTarget;

export const useBattery = () => {
  const battery = reactive<Battery>({
    charging: false,
    chargingTime: 0,
    dischargingTime: 0,
    level: 0,
  });
  const isSupported = typeof navigator !== 'undefined' && typeof (navigator as any).getBattery === 'function';
  const isAvailable = ref(false);
  let manager: BatteryManager | undefined;
  let disposed = false;
  const events = ['chargingchange', 'chargingtimechange', 'dischargingtimechange', 'levelchange'];

  const updateBattery = () => {
    const level = manager?.level;
    isAvailable.value = typeof level === 'number' && Number.isFinite(level) && level >= 0 && level <= 1;
    if (!isAvailable.value || !manager) return;
    battery.level = level! * 100;
    battery.charging = manager.charging;
    battery.chargingTime = manager.chargingTime;
    battery.dischargingTime = manager.dischargingTime;
  };

  const calcDischargingTime = computed(() => {
    const hour = Math.floor(battery.dischargingTime / 3600);
    const minute = Math.floor((battery.dischargingTime / 60) % 60);
    return `${hour}小时${minute}分钟`;
  });

  const batteryStatus = computed(() => {
    if (battery.charging && battery.level >= 100) return '已充满';
    return battery.charging ? '充电中' : '已断开电源';
  });

  onMounted(async () => {
    if (!isSupported) return;
    try {
      const result = await (navigator as any).getBattery();
      if (disposed || !result) return;
      manager = result;
      updateBattery();
      events.forEach(event => manager?.addEventListener(event, updateBattery));
    } catch {
      isAvailable.value = false;
    }
  });

  onUnmounted(() => {
    disposed = true;
    events.forEach(event => manager?.removeEventListener(event, updateBattery));
  });

  return { battery, isSupported, isAvailable, batteryStatus, calcDischargingTime } as const;
};
