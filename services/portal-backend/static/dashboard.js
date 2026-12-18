import { computed, createApp, ref } from "./vendor/vue.esm-browser.prod.js";
import { usePolling } from "./polling.js";
import { age } from "./format.js";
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
    const debug = new URLSearchParams(window.location.search).get("debug") === "1";
    const selectedRestaurantId = ref(
      window.location.pathname.match(/^\/restaurant\/([12])\/?$/)?.[1] ?? "1",
    );
    const resetting = ref(false);
    const resetMessage = ref("");
    const { data: live, failed, retry } = usePolling(
      () => `/api/live?restaurant_id=${encodeURIComponent(selectedRestaurantId.value)}`
        + (debug ? "&debug=1" : ""),
      10000,
      {
        stopWhen: snapshot => snapshot.enabled === false,
      },
    );
    const lastUpdated = computed(() => {
      const timestamps = (live.value?.outlook?.predictions ?? [])
        .map(row => row.predicted_at)
        .filter(Boolean)
        .sort();
      return timestamps[timestamps.length - 1] ?? live.value?.outlook?.issued_at ?? null;
    });
    const latestMessageJson = computed(() => {
      const message = live.value?.latest_message?.message;
      return message ? JSON.stringify(message, null, 2) : "";
    });
    const latestMessageTimestamp = computed(() => {
      const timestamp = live.value?.latest_message?.timestamp;
      return timestamp == null ? "" : new Date(timestamp).toLocaleString();
    });
    async function resetLive() {
      if (!window.confirm("Clear live data and wait for new Kafka events? Historical data will not be deleted.")) return;
      resetting.value = true;
      resetMessage.value = "";
      try {
        const response = await fetch("/api/live/reset", { method: "POST" });
        if (!response.ok) throw new Error(`Reset failed (${response.status})`);
        resetMessage.value = "Live snapshot and latest Kafka message cleared. New stream messages will appear automatically.";
        retry();
      } catch (error) {
        resetMessage.value = `Could not clear live data: ${error.message}`;
      } finally {
        resetting.value = false;
      }
    }
    return {
      debug, live, failed, selectedRestaurantId, lastUpdated, age,
      latestMessageJson, latestMessageTimestamp,
      resetting, resetMessage, resetLive,
    };
  },
}).mount("#dashboard");
