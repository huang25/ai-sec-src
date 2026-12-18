<script setup lang="ts">
import { Button, message } from 'ant-design-vue'
import { ref } from 'vue'

const props = withDefaults(defineProps<{
  available: boolean
  permitted: boolean
  resume: () => Promise<unknown>
  type?: 'primary' | 'link'
}>(), { type: 'primary' })
const pending = ref(false)
async function continueEvaluation() {
  if (pending.value || !props.available || !props.permitted) {
    return
  }
  pending.value = true
  try {
    await props.resume()
    message.success('已继续测评')
  }
  catch {
    message.error('暂时无法继续测评，请稍后重试或联系管理员')
  }
  finally {
    pending.value = false
  }
}
</script>

<template>
  <Button v-if="permitted" :type="type" :loading="pending" :disabled="pending || !available"
          :title="available ? undefined : '任务暂时无法继续，请联系管理员处理'" @click="continueEvaluation"
  >
    继续测评
  </Button>
</template>
