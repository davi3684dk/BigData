import { ref, watch } from "./vendor/vue.esm-browser.prod.js";

// A URL change (including a retry) cancels the previous request and its timer.
export function usePolling(url, interval, { stopWhen = () => false } = {}) {
  const data = ref(null);
  const failed = ref(false);
  const errorMessage = ref("");
  const checked = ref("");
  const attempt = ref(0);

  watch([url, attempt], ([path], previous, onCleanup) => {
    let timer;
    const controller = new AbortController();
    onCleanup(() => {
      controller.abort();
      clearTimeout(timer);
    });
    data.value = null;
    checked.value = "";
    failed.value = false;
    errorMessage.value = "";
    if (!path) return;

    async function refresh() {
      const timeoutMilliseconds = 8000;
      const timeout = AbortSignal.timeout(timeoutMilliseconds);
      let stopped = false;
      try {
        const response = await fetch(path, {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, timeout]),
        });
        if (!response.ok) {
          let body;
          try {
            body = await response.json();
          } catch {
            body = null;
          }
          const diagnostics = [
            body?.error,
            body?.error_type,
            body?.sqlstate ? `SQLSTATE ${body.sqlstate}` : "",
            body?.error_detail,
          ].filter(Boolean);
          throw new Error([
            `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`,
            ...diagnostics,
          ].join(" · "));
        }
        const snapshot = await response.json();
        if (controller.signal.aborted) return;
        data.value = snapshot;
        checked.value = new Date().toLocaleTimeString("en-GB");
        failed.value = false;
        errorMessage.value = "";
        stopped = stopWhen(snapshot);
      } catch (error) {
        if (controller.signal.aborted) return;
        failed.value = true;
        errorMessage.value = timeout.aborted
          ? `Request timed out after ${timeoutMilliseconds / 1000} seconds`
          : error instanceof Error ? error.message : String(error);
        stopped = stopWhen();
      }
      if (!stopped) timer = setTimeout(refresh, interval);
    }
    refresh();
  }, { immediate: true });

  return {
    data, failed, errorMessage, checked,
    retry: () => attempt.value++,
  };
}
