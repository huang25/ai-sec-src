import { inject } from 'vue'

export const prototypeContextKey = Symbol('ai-sec-pharmacy-manager')
export function usePrototypeContext() {
  const state = inject(prototypeContextKey)
  if (!state) {
    throw new Error('Pharmacy context must be provided by the route view')
  }
  return state
}
