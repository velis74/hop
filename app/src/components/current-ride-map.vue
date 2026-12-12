<template><div /></template>

<script setup lang="ts">
import type { Coordinates } from '../composables/use-geolocation';
import type { CurrentState } from '../journeys/model';
import type { Journey } from '../journeys/types';

defineProps<{ journey: Journey; state: CurrentState; position: Coordinates | null }>();
</script>
