import { createHash } from 'node:crypto'

/** Stable digest for JSON business snapshots; object key order does not change identity. */
export function documentHash(value: unknown): string {
  const canonical = (v: any): any => Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(key => [key, canonical(v[key])])) : v
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
}
