export default {
  props: ["kind"],
  template: `
    <svg class="weather-icon" viewBox="0 0 24 24" aria-hidden="true">
      <template v-if="kind === 'clear'">
        <circle cx="12" cy="12" r="4"></circle>
        <path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"></path>
      </template>
      <template v-else-if="kind === 'partly'">
        <circle cx="8" cy="8" r="3"></circle>
        <path d="M8 2v1m-6 5h1m1.8-4.2.7.7m7.7-.7-.7.7"></path>
        <path d="M7 19h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 13a3.5 3.5 0 0 0 1 6z"></path>
      </template>
      <template v-else>
        <path d="M7 19h10a4.5 4.5 0 0 0 .6-9A6.5 6.5 0 0 0 5 11.5 3.8 3.8 0 0 0 7 19z"></path>
        <path v-if="kind === 'rain'" d="m8 20-1 2m5-2-1 2m5-2-1 2"></path>
      </template>
    </svg>`,
};
