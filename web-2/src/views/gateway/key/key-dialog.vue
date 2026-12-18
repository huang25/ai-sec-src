<script lang="ts" setup>
import { useGatewayDialog } from '../service/useGatewayDialog'
import { Icon } from '@/components/basic/icon'
import { dialogDescription } from '@/components/basic/console-dialog/descriptions'

const props = withDefaults(defineProps<{
  open: boolean
  name: string
  title: string
  wide?: boolean
  busy?: boolean
}>(), { wide: false, busy: false })
const emit = defineEmits<{ (event: 'update:open', value: boolean): void }>()
const titleId = `gateway-key-${props.name}-title`
const close = () => { if (!props.busy) emit('update:open', false) }
useGatewayDialog(() => props.open, close, titleId, () => props.busy)
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="ay-scope">
      <div class="modal-backdrop ay-page console-v02">
        <section class="modal gateway-key-dialog" :class="{ wide }" role="dialog" aria-modal="true" :aria-labelledby="titleId" :aria-busy="busy">
          <header class="modal-header">
            <div><h2 :id="titleId">{{ title }}</h2><p class="console-dialog-description">{{ dialogDescription(title) }}</p></div>
            <button class="icon-button" type="button" aria-label="关闭对话框" :disabled="busy" @click="close"><Icon class="icon" icon="ant-design:close-outlined" /></button>
          </header>
          <div class="modal-body"><slot /></div>
          <footer class="modal-footer"><slot name="footer"><button class="ay-btn" type="button" :disabled="busy" @click="close">关闭</button></slot></footer>
        </section>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.gateway-key-dialog .modal-header { flex-shrink: 0; }
.gateway-key-dialog .modal-body { overscroll-behavior: contain; }
</style>
