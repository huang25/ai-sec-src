<script setup lang="ts">
import { computed, useId } from 'vue'

const props = withDefaults(defineProps<{ dimension?: string | null; size?: number }>(), { size: 44 })
const uid = useId()
const paint = `dimension-paint-${uid}`
const glow = `dimension-glow-${uid}`
// 内置四维度及其同义名称使用语义图标；文本规则、未知和未命名维度统一回退。
const kind = computed(() => {
  const name = String(props.dimension || '').replace(/\s/g, '')
  if (/技术规范|摄制|音画|技术融合|信息技术/.test(name)) return 'quality'
  if (/教学资源|课程资源|教学设计|作业|练习/.test(name)) return 'resources'
  if (/教学过程|教学环节|教学方法|教学策略|课堂互动|师生互动/.test(name)) return 'process'
  if (/目标内容|教学目标|教学内容|课程目标|学习目标/.test(name)) return 'target'
  return 'analysis'
})
</script>

<template>
  <svg class="report-dimension-icon" :data-kind="kind" :width="size" :height="size" viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient :id="paint" x1="12" y1="11" x2="34" y2="38" gradientUnits="userSpaceOnUse"><stop stop-color="#83C5FF" /><stop offset=".48" stop-color="#4A76F8" /><stop offset="1" stop-color="#4A53F8" /></linearGradient>
      <radialGradient :id="glow"><stop stop-color="#A5DCFF" stop-opacity=".65" /><stop offset="1" stop-color="#EAF5FF" stop-opacity="0" /></radialGradient>
    </defs>
    <circle cx="24" cy="24" r="23" fill="#FFFFFF" fill-opacity=".78" stroke="#DEEBFF" />
    <circle cx="24" cy="26" r="20" :fill="`url(#${glow})`" />
    <ellipse cx="24" cy="38" rx="11" ry="3" fill="#83B7F7" opacity=".13" />
    <g v-if="kind === 'target'">
      <circle cx="23" cy="25" r="12" :fill="`url(#${paint})`" stroke="#FFFFFF" stroke-opacity=".7" />
      <circle cx="23" cy="25" r="7.5" stroke="#FFFFFF" stroke-width="1.5" stroke-opacity=".88" />
      <circle cx="23" cy="25" r="3" fill="#D8F8FF" />
      <path d="M23 25L35 13M29 13H35V19" stroke="#64D9F5" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M14 22C15 18 18 15 22 14" stroke="#FFFFFF" stroke-opacity=".6" stroke-linecap="round" />
    </g>
    <g v-else-if="kind === 'process'">
      <path d="M24 20V25M15 29V25H33V29" stroke="#85A8F6" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
      <rect x="18" y="10" width="12" height="10" rx="3" :fill="`url(#${paint})`" stroke="#FFFFFF" stroke-opacity=".7" />
      <rect x="9" y="28" width="12" height="10" rx="3" :fill="`url(#${paint})`" stroke="#FFFFFF" stroke-opacity=".7" />
      <rect x="27" y="28" width="12" height="10" rx="3" :fill="`url(#${paint})`" stroke="#FFFFFF" stroke-opacity=".7" />
      <path d="M21 13H27M12 31H18M30 31H36" stroke="#FFFFFF" stroke-opacity=".65" stroke-linecap="round" />
    </g>
    <g v-else-if="kind === 'resources'">
      <path d="M11 16L24 12L37 16V37L24 34L11 37V16Z" fill="#C9E6FF" stroke="#FFFFFF" stroke-opacity=".8" />
      <path d="M11 13C16 12 20 13 24 16C28 13 32 12 37 13V33C32 32 28 33 24 36C20 33 16 32 11 33V13Z" :fill="`url(#${paint})`" stroke="#FFFFFF" stroke-opacity=".7" stroke-linejoin="round" />
      <path d="M24 16V35M15 18C17 18 19 19 21 20M15 23C17 23 19 24 21 25M28 20C30 19 32 18 34 18M28 25C30 24 32 23 34 23" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round" stroke-opacity=".8" />
    </g>
    <g v-else-if="kind === 'quality'">
      <path d="M24 9L37 14V24C37 31 31 36 24 40C17 36 11 31 11 24V14L24 9Z" :fill="`url(#${paint})`" stroke="#FFFFFF" stroke-opacity=".75" stroke-linejoin="round" />
      <path d="M24 12L14 16V23C14 26 15 29 18 32" stroke="#FFFFFF" stroke-opacity=".4" stroke-linecap="round" />
      <path d="M18 24L22 28L31 19" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
    </g>
    <g v-else>
      <rect x="11" y="11" width="26" height="26" rx="7" :fill="`url(#${paint})`" stroke="#FFFFFF" stroke-opacity=".75" />
      <path d="M17 29V25M24 29V19M31 29V22" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round" />
      <path d="M16 15H25" stroke="#FFFFFF" stroke-opacity=".45" stroke-linecap="round" />
      <circle cx="33" cy="14" r="4" fill="#77DBF5" stroke="#FFFFFF" />
    </g>
  </svg>
</template>

<style scoped>
.report-dimension-icon { display: block; flex: 0 0 auto; overflow: visible; }
</style>
