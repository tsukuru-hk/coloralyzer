<template>
  <primitive v-if="group" :object="group" />
</template>

<script setup lang="ts">
import { shallowRef, watch, toRef, onScopeDispose } from 'vue'
import type { Group } from 'three'
import type { WireframeGamut } from '@/domain/colorSpace'
import { buildReferenceGrid, disposeReferenceGrid } from './referenceGrid'

const props = withDefaults(defineProps<{
  wireframeGamut?: WireframeGamut
}>(), {
  wireframeGamut: 'srgb',
})

const group = shallowRef<Group | null>(null)

watch(toRef(props, 'wireframeGamut'), (wg) => {
  disposeReferenceGrid(group.value)
  group.value = buildReferenceGrid(wg)
}, { immediate: true })

onScopeDispose(() => {
  disposeReferenceGrid(group.value)
})
</script>
