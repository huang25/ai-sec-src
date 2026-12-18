import { inject } from 'vue'

export const businessReferenceDataContextKey = Symbol('ai-sec-business-reference-data')
export function usePrototypeContext() {
  const state = inject(businessReferenceDataContextKey)
  if (!state) {
    throw new Error('Data source context must be provided by the route view')
  }
  return state
}
