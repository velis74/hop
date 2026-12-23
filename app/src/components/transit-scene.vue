<template>
  <span class="transit-scene" aria-hidden="true">
    <svg class="city" viewBox="0 0 400 205" aria-hidden="true">
      <defs>
        <pattern :id="windows" width="19" height="22" patternUnits="userSpaceOnUse">
          <rect width="8" height="13" fill="#ffdd8f" />
        </pattern>
      </defs>
      <circle cx="287" cy="93" r="85" class="sun" fill="#fff0a0" />
      <path
        class="stars"
        fill="#ffffdd"
        d="M167 66l3 7 6 3-6 2-3 7-2-7-7-2 7-3ZM328 14l3 7 6 3-6 2-3 7-2-7-7-2 7-3ZM211 14l2 4 5 2-5 2-2 5-2-5-5-2 5-2Z"
      />
      <path
        class="cloud"
        fill="#fff9dc"
        d="M229 51q0-10 12-10c6-18 25-18 33-4q14-3 18 14ZM109 125q5-11 20-10 18-21 34-1 16-2 17 11Z"
      />
      <path d="M153 152 234 75l49 38 53-56 64 45v87H0z" fill="#e88a97" />
      <path d="m225 84 9-9 24 19-16-5-7 6-3-11-8 8-11 2Z" fill="#fff3db" />
      <path d="M0 166q83-33 147-10 67-52 155-37l98-21v125H0Z" fill="#a16baf" />
      <g fill="#624779">
        <path d="M177 145v-30h14v-19h12v17h12v-8h14v12h9v25Z" />
        <path d="m188 96 9-10 9 10ZM197 87V73l13 4-12 5" />
        <path d="M0 159q55-13 100 8 57-43 189-41l111 30v61H0Z" />
      </g>
      <g fill="#ffd691"><path d="M194 99h5v8h-5zm24 11h6v4h-6z" /></g>

      <g class="town">
        <g v-for="i in 21" :key="i" :transform="`translate(${i * 29 - 185} ${184 - heights[i % heights.length]})`">
          <path d="M0 0 15-12 30 0v55H0Z" :fill="houses[i % houses.length]" />
          <path d="M0 1 15-12 30 1Z" fill="#693a62" />
          <rect x="4" y="5" width="22" height="39" :fill="`url(#${windows})`" />
        </g>
      </g>
      <path fill="#343055" d="M0 186h400v72H0Z" />
      <path stroke="#a98dfd" stroke-width="3" d="M0 192h400M0 199h400" />
      <g class="vehicle" stroke="#291f40" stroke-width="2.4" stroke-linejoin="round">
        <g v-if="!train">
          <rect x="32" y="146" width="122" height="39" rx="8" fill="#fd7465" />
          <path d="M35 175h116" stroke="#ffdc84" stroke-width="6" />
          <rect v-for="i in 6" :key="i" :x="21 + i * 18" y="152" width="14" height="15" rx="2" fill="#322f50" />
          <circle cx="55" cy="183" r="6" fill="#877cbe" />
          <circle cx="130" cy="183" r="6" fill="#877cbe" />
        </g>
        <g v-else>
          <path d="M-50 183v-31h200q24 0 50 26 3 6-9 6Z" fill="#fffaf0" />
          <path d="M-40 176h233" stroke="#fe6557" stroke-width="6" />
          <path fill="#211e47" d="M149 157h19l16 11h-25Z" />
          <path d="m159 162 9 1" stroke="#aca2ff" />
          <g v-for="i in 9" :key="i" :transform="`translate(${i * 17 - 28} 0)`">
            <rect y="158" width="13" height="10" rx="3" fill="#413c6a" />
            <path d="M3 165l4-4" stroke="#aaa8fc" />
          </g>
          <path d="M20 152v30m63-30v30m23-31-10-9 15-6h-23" fill="none" />
          <circle v-for="i in 4" :key="i" :cx="i * 44 - 22" cy="185" r="3" fill="#211933" />
        </g>
      </g></svg
    ><svg
      v-if="!cityOnly"
      class="dragon"
      viewBox="0 0 210 206"
      fill="none"
      stroke="#251c3b"
      stroke-width="4"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <g class="dragonbody">
        <path class="wing" d="M154 144q14-53 53-61l-7 26 14-4-14 40-12 9-32 19Z" fill="#7cdf60" />
        <path d="M112 123q-7 29-34 46-19 9-4 26h100q20-18-13-91Z" fill="#93e962" />
        <path d="M82 193q14-36 47-49l5 49" fill="#fff59a" />
        <path d="m75 60-8-30q0-11 10-5l22 21m30-13 19-20q9-8 9 5l-4 35" fill="#ffda54" />
        <path d="M60 99C22 22 161-7 172 83" stroke-width="15" />
        <path d="M60 99C22 22 161-7 172 83" stroke="#9c7dff" stroke-width="8" />
        <path d="M149 54q27-31 45-23-9 23-26 35" fill="#adfa62" />
        <path d="M43 87Q42 47 83 42q72-19 88 37 15 68-45 74-43 5-74-7-38-11-32-37 1-13 23-22Z" fill="#b2fb69" />
        <path d="M70 53q-14 6-16 17" stroke="white" stroke-width="7" />
        <g class="eyes">
          <g v-for="x in [64, 107]" :key="x">
            <ellipse :cx="x" cy="84" rx="15" ry="21" fill="white" />
            <ellipse :cx="x - 4" cy="87" rx="8" ry="13" fill="#251c3b" />
            <circle :cx="x - 6" cy="81" r="3" fill="white" stroke="none" />
          </g>
        </g>
        <path d="M24 104q12-19 52-6 17 8 32 6" fill="#b2fb69" />
        <path d="M28 103q13-14 48-5l13 8-58 14Z" stroke="none" fill="#b2fb69" />
        <path d="m39 107 1-3m17 4 1-3" stroke-width="5" />
        <ellipse cx="123" cy="110" rx="12" ry="6" fill="#fa987b" stroke="none" />
        <path v-if="late" d="M66 135q11-17 28-8M57 60l17-7m24-1 19 5" />
        <path v-else-if="happy" d="M49 120q28 4 59-7-11 40-42 26Z" fill="#fa7788" />
        <g v-else>
          <path d="M38 122q32 16 68-5" />
          <path d="m84 125 9 10 5-14" fill="white" />
        </g>
        <rect transform="rotate(13 163 88)" x="145" y="58" width="43" height="66" rx="20" fill="#7150ce" />
        <rect transform="rotate(13 174 91)" x="156" y="62" width="37" height="59" rx="18" fill="#c1a6ff" />
        <path d="m180 76-13 15 9 1-6 13 14-16-10-1Z" fill="#fff584" stroke-width="2" />
        <path d="M61 191q10-21 28-10l13 13H60Z" fill="#b2fb69" />
        <path d="M156 167q-9-13-22-6-21 13-3 26l20-1" fill="#a1ed56" />
        <path d="M124 170l6 4m-6 6 6 1" stroke-width="3" />
        <path d="M50 195h132" stroke-width="6" />
      </g>
      <g class="note" stroke-width="3" fill="#241938">
        <path d="M36 58V35l-15-3v18M21 39l15 3" />
        <ellipse cx="17" cy="51" rx="5" ry="4" />
        <ellipse cx="32" cy="59" rx="5" ry="4" />
      </g>
      <path d="m178 0 4 9 10 3-10 3-4 10-3-10-9-3 9-3Z" fill="white" stroke-width="2.5" />
    </svg>
  </span>
</template>
<script setup lang="ts">
import { useId } from 'vue';

defineProps<{ train?: boolean; late?: boolean; happy?: boolean; cityOnly?: boolean }>();
const windows = useId();
const heights = [23, 40, 28, 30, 17];
const houses = ['#f28370', '#ffc885', '#ad8af9', '#ec667d'];
</script>
<style scoped>
.transit-scene {
  display: block;
  position: relative;
  flex: none;
  width: min(45%, 16rem);
  align-self: end;
  aspect-ratio: 400/222;
}
.city {
  position: absolute;
  width: 100%;
  bottom: 0;
  left: 0;
}
.dragon {
  position: absolute;
  width: 48%;
  right: 0;
  bottom: 5%;
  overflow: visible;
}
.stars {
  display: none;
}
.v-theme--dark .stars {
  display: block;
}
.v-theme--dark .sun {
  fill: #f4ecff;
}
.eyes,
.wing,
.dragonbody {
  transform-box: fill-box;
  transform-origin: center;
}
.wing {
  transform-origin: left bottom;
}
@media (prefers-reduced-motion: no-preference) {
  html.experience-lively .vehicle {
    animation: arrive 2s cubic-bezier(0.15, 0.55, 0.3, 1);
  }
  html.experience-lively .cloud {
    animation: drift 4s ease-out;
  }
  html.experience-lively .town {
    animation: pass 1.8s ease-out;
  }
  html.experience-lively .dragonbody {
    animation: hop 1.5s ease-in-out 3;
  }
  html.experience-lively .eyes {
    animation: blink 2.2s 2;
  }
  html.experience-lively .wing {
    animation: flap 0.55s 7;
  }
  html.experience-lively .note {
    animation: music 1.5s 3;
  }
}
@keyframes arrive {
  from {
    transform: translateX(-225px);
  }
  78% {
    transform: translateX(7px);
  }
}
@keyframes pass {
  from {
    transform: translateX(140px);
  }
}
@keyframes drift {
  from {
    transform: translate(-50px, 8px);
  }
}
@keyframes hop {
  35% {
    transform: translateY(-13px) rotate(-7deg);
  }
  60% {
    transform: rotate(3deg);
  }
}
@keyframes blink {
  0%,
  88%,
  100% {
    transform: scaleY(1);
  }
  94% {
    transform: scaleY(0.04);
  }
}
@keyframes flap {
  50% {
    transform: rotate(18deg);
  }
}
@keyframes music {
  0%,
  100% {
    opacity: 0;
    transform: translate(0, 10px);
  }
  50% {
    opacity: 1;
  }
  90% {
    transform: translate(8px, -15px);
  }
}
</style>
