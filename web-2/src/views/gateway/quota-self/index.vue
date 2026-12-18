<script setup lang="ts">
import { onMounted } from 'vue';
import { useRouter } from 'vue-router';

defineOptions({ name: 'GwQuotaSelf' });
const router = useRouter();
onMounted(() => router.replace({ path: '/dashboard/overview', query: { scope: 'self' } }));
</script>

<template><p role="status">正在前往数据概览…</p></template>
