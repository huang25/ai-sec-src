<script setup lang="ts">
  import ConsoleInput from './ConsoleInput.vue';

  const model = defineModel<string>({ required: true });
  const props = withDefaults(defineProps<{ clearable?: boolean }>(), { clearable: true });
</script>

<template>
  <ConsoleInput v-model="model" search :clearable="props.clearable" />
</template>
