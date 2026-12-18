<script setup>
import { usePrototypeContext } from '../context.js'
import PharmacyDrugList from '../pharmacy/PharmacyDrugList.vue'
import PharmacyMaterialsList from '../pharmacy/PharmacyMaterialsList.vue'
import PharmacyReviewDetail from '../pharmacy/PharmacyReviewDetail.vue'
import '../pharmacy/pharmacy.css'

const { pharmacy: p } = usePrototypeContext()
</script>

<template>
  <div class="med-app">
    <p v-if="p.fallback" class="med-alert" role="status">
      本地数据读取异常，已回落到示例数据。
    </p>
    <ul v-if="p.rejected.length" class="med-alert med-rejected">
      <li v-for="(item, index) in p.rejected" :key="index">
        {{ item.name }}：{{ item.reason }}
      </li>
      <li><button class="ay-link" @click="p.rejected = []">关闭提示</button></li>
    </ul>
    <PharmacyMaterialsList v-if="p.materialsDrug" />
    <PharmacyReviewDetail v-else-if="p.current" />
    <PharmacyDrugList v-else />
  </div>
</template>
