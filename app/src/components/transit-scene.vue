<template>
  <svg aria-hidden="true" focusable="false" class="transit-scene" viewBox="0 0 240 96" fill="none">
    <circle cx="175" cy="43" r="36" fill="#ffce42" />
    <path class="cloud" fill="white" d="M41 28a9 9 0 0 1 10-10 15 15 0 0 1 29 1 8 8 0 0 1 10 9Z" />
    <path fill="#978aff" d="m0 88 60-47 20 12 50-46 84 81Z" />
    <path fill="#fff" d="m107 28 23-21 22 21-18-6-10 8-5-7Z" />
    <path fill="#40d5a5" d="M0 96q36-59 115-27 56-46 125-38v65Z" />
    <path fill="#087e6b" d="M33 96q98-56 207-29v29Z" />
    <g stroke="#191d42" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">
      <path d="M17 86h225" />
      <path d="M213 85V42" />
      <circle cx="213" cy="40" r="10" fill="#ff7368" />
      <path d="M209 40h8" stroke="white" />
      <g class="vehicle">
        <g v-if="train">
          <path d="m82 45 14-10-13-5h28" />
          <path fill="#faf7ff" d="M31 80V45h113q21 0 41 29 4 6-7 6Z" />
          <path fill="#5843cc" d="M32 68h147l5 8H32Z" stroke="none" />
          <path fill="#212852" d="M144 51h16l14 12h-20Z" />
          <path d="M70 46v33m49-33v33" />
        </g>
        <g v-else>
          <rect x="49" y="39" width="130" height="41" rx="9" fill="#ff815b" />
          <path d="M51 69h126v5H51Z" fill="#ffdf54" stroke="none" />
          <path fill="#27264a" d="M153 48h25v16h-25Z" />
          <path d="M159 60l9-8" stroke="#91eff0" />
          <path d="M174 70h4" stroke="white" />
          <rect x="64" y="34" width="42" height="5" rx="2" fill="#fff" />
        </g>
        <g v-for="x in train ? [40, 77, 95, 125] : [57, 76, 95, 114, 133]" :key="x">
          <rect :x="x" y="51" width="13" height="12" rx="2" fill="#98edff" />
          <path :d="`M${x + 3} 59l4-5`" stroke="white" stroke-width="2" />
        </g>
        <circle v-for="x in [74, 152]" :key="x" :cx="x" cy="79" r="6" fill="white" stroke-width="5" />
      </g>
      <path d="M17 61h22M7 71h20" stroke="white" />
    </g>
    <path class="spark" fill="white" d="M194 6q0 12 12 12-12 0-12 12 0-12-12-12 12 0 12-12" />
  </svg>
</template>

<script setup lang="ts">
defineProps<{ train?: boolean }>();
</script>

<style scoped>
.transit-scene {
  display: block;
  width: min(39%, 16rem);
  flex: none;
  align-self: end;
}

@media (prefers-reduced-motion: no-preference) {
  html.experience-lively .vehicle {
    animation: arrive 1.15s cubic-bezier(0.18, 0.8, 0.32, 1);
  }

  html.experience-lively .cloud {
    animation: drift 4s ease-out;
  }

  html.experience-lively .spark {
    transform-box: fill-box;
    transform-origin: center;
    animation: twinkle 1.4s ease-in-out 3;
  }
}

@keyframes arrive {
  from {
    transform: translateX(-190px);
  }
  78% {
    transform: translateX(5px);
  }
  90% {
    transform: translateY(-2px);
  }
}

@keyframes drift {
  from {
    transform: translateX(45px);
  }
}

@keyframes twinkle {
  50% {
    transform: scale(0.4) rotate(45deg);
  }
}
</style>
