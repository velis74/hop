<template><div /></template>

<script setup lang="ts">
import type { Coordinates } from '../composables/use-geolocation';

defineProps<{ position: Coordinates | null; located: boolean; locationFailed: boolean }>();
defineEmits<{ locate: [] }>();
</script>
