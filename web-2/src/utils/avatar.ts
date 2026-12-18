import defaultAvatar from '@/assets/images/default-avatar.png';

export { defaultAvatar };

export function getAvatarUrl(path?: string | null): string {
  const value = path?.trim();
  if (!value) return defaultAvatar;
  if (/^(?:https?:|data:|blob:|\/\/)/i.test(value)) return value;
  return import.meta.env.VITE_BASE_API_URL + value;
}
