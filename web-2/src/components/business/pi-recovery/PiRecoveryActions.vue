<script setup lang="ts">
import { ref } from 'vue'

const props = defineProps<{
  status: string
  available: boolean
  permitted: boolean
  reason?: string | null
  notice?: string | null
  resume: () => Promise<unknown>
  canDeliver?: boolean
  deliveryPermitted?: boolean
  delivery?: () => Promise<unknown>
}>()
const pending = ref(false)
const error = ref('')
async function continueTask() {
  if (pending.value || !props.permitted || !props.available || props.status !== 'interrupted') return
  pending.value = true
  error.value = ''
  try { await props.resume() }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '继续任务失败，请稍后重试' }
  finally { pending.value = false }
}
async function deliver() {
  if (pending.value || !(props.deliveryPermitted ?? props.permitted) || !props.canDeliver || !props.delivery) return
  pending.value = true
  error.value = ''
  try { await props.delivery() }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '补交附件失败，请稍后重试' }
  finally { pending.value = false }
}
</script>

<template>
  <span class="pi-recovery-actions">
    <span v-if="status === 'recovering'" role="status">正在恢复原任务…</span>
    <template v-else-if="status === 'interrupted'">
      <button v-if="available && permitted" class="ay-btn ay-btn-small" type="button" :disabled="pending" @click="continueTask">
        {{ pending ? '正在提交…' : '继续任务' }}
      </button>
      <span v-if="reason" role="status">{{ reason }}</span>
      <span v-else-if="notice" role="status">{{ notice }}</span>
    </template>
    <span v-if="error" role="alert">{{ error }}</span>
    <button v-if="canDeliver && delivery && (deliveryPermitted ?? permitted)" class="ay-btn ay-btn-small" type="button" :disabled="pending" @click="deliver">
      {{ pending ? '正在提交…' : '补交附件' }}
    </button>
  </span>
</template>
