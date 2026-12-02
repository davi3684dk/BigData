import { computed, createApp, ref } from "./vendor/vue.esm-browser.prod.js";
import { usePolling } from "./polling.js";
import LiveOverview from "./components/live-overview.js";
import WeeklyOutlook from "./components/weekly-outlook.js";
import DailyHistory from "./components/daily-history.js";

createApp({
  components: { LiveOverview, WeeklyOutlook, DailyHistory },
  data: () => ({ now: Date.now(), ageTimer: null }),
  mounted() {
    this.ageTimer = setInterval(() => { this.now = Date.now(); }, 1000);
  },
  beforeUnmount() {
    clearInterval(this.ageTimer);
  },
  setup() {
    const selectedRestaurantId = ref("");
    const resetting = ref(false);
    const resetMessage = ref("");
    const { data: live, failed, checked, retry } = usePolling(() => "/api/live", 10000, {
      stopWhen: snapshot => snapshot.enabled === false,
    });
    async function resetLive() {
      if (!window.confirm("Clear live data and wait for new Kafka events? Historical data will not be deleted.")) return;
      resetting.value = true;
      resetMessage.value = "";
      try {
        const response = await fetch("/api/live/reset", { method: "POST" });
        if (!response.ok) throw new Error(`Reset failed (${response.status})`);
        resetMessage.value = "Live snapshot cleared. New stream messages will appear automatically.";
        retry();
      } catch (error) {
        resetMessage.value = `Could not clear live data: ${error.message}`;
      } finally {
        resetting.value = false;
      }
    }
    const restaurants = computed(() => {
      const ids = live.value?.restaurant_ids
        ?? (live.value?.outlook?.predictions ?? []).map(row => row.restaurant_id);
      return [...new Set(ids.filter(id => id != null && id !== "").map(String))]
        .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
    });
    return {
      live, failed, checked, restaurants, selectedRestaurantId,
      resetting, resetMessage, resetLive,
    };
  },
}).mount("#dashboard");
