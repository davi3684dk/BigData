# Flask portal backend

One Flask process serves the dashboard and its JSON API on port 8080. A background Kafka consumer keeps the last received current-weather record and order prediction in memory. PostgreSQL supplies history on request.

## Deploy with Kafka in Kubernetes

The Deployment uses the official Python 3.12 slim image from Docker Hub, so the cluster must be able to
pull that image. The deploy script publishes the Python source, requirements,
and dashboard assets as a ConfigMap. Dependencies are installed into a
temporary pod directory at startup, so the pod also needs network access to
the Python package index.

```powershell
.\deploy.ps1
kubectl port-forward -n bd-gr-06 svc/portal-backend 8080:8080
```

On Linux or WSL with `kubectl` available in `PATH`, use the Bash script:

```bash
bash deploy.sh
kubectl port-forward -n bd-gr-06 svc/portal-backend 8080:8080
```

The script updates the ConfigMap with server-side apply (avoiding the
client-side last-applied annotation size limit), applies the Deployment and
Service, and restarts the pod so it reads the latest files. It defaults to
namespace `bd-gr-06`; set `NAMESPACE` to deploy alongside PostgreSQL and Kafka
in another namespace. Kubernetes pulls the Python image when it is not already
cached on the selected node.

The database host and name default to `postgresql` and `bigdata`. The
username and password are read from Kubernetes Secret
`portal-postgresql-credentials` (keys `username` and `password`). Create or
update the Secret in the deployment namespace before deploying. This PowerShell
example prompts for the credentials instead of putting the password in the
command history or repository:

```powershell
$namespace = 'bd-gr-06'
$dbUsername = Read-Host 'PostgreSQL username'
$dbPassword = Read-Host 'PostgreSQL password' -AsSecureString
$plainPassword = [System.Net.NetworkCredential]::new('', $dbPassword).Password
try {
    kubectl create secret generic portal-postgresql-credentials `
        --namespace $namespace `
        --from-literal=username=$dbUsername `
        --from-literal=password=$plainPassword `
        --dry-run=client -o yaml |
        kubectl apply --namespace $namespace -f -
}
finally {
    Remove-Variable dbUsername, dbPassword, plainPassword -ErrorAction SilentlyContinue
}
```

Open `/restaurant/1` or `/restaurant/2` to view each restaurant separately.
The base URL `/` redirects to `/restaurant/1`.

## Endpoints

| Request | Response |
| --- | --- |
| `GET /health` | HTTP process status |
| `GET /api/live` | Latest weather observation, last received prediction, available restaurant IDs, the most recently consumed decoded Kafka message and its topic metadata, and a live outlook containing the forecast issue, target days and matching restaurant predictions. Add `restaurant_id` to scope live predictions to one restaurant. The dashboard shows relative ages based on forecast issue and prediction generation timestamps. |
| `POST /api/live/reset` | Clears the portal's in-memory live data and latest-message debug snapshot, then moves its Kafka consumer to the current end of each topic. New messages repopulate the live dashboard; database history and Kafka data are not deleted. |
| `GET /api/history?latest=14` | Latest 14 completed forecast days, used to initialize the dashboard history filters. `latest` also accepts 7, 30 or 90. Add `restaurant_id` to scope results to one restaurant. |
| `GET /api/history?from=YYYY-MM-DD&to=YYYY-MM-DD` | Daily actuals, predictions and weather for the requested range. Keeps the latest prediction for each restaurant and date. Add `restaurant_id` to scope results to one restaurant. |
| `GET /api/history/YYYY-MM-DD` | Weather observations and comparisons for one date. Add `restaurant_id` to return one restaurant. |

Append `?debug=1` to a restaurant page URL to show the latest Kafka message and
history-request diagnostics. Database error details are returned only for
history API requests that also include `debug=1`.

The comparison reads from the `predictions_vs_actual` view, which provides the
predicted and actual orders and revenue for each restaurant and prediction
date. The response exposes `predicted_at` as `issued_at` for dashboard
compatibility.
The latest-history endpoint keeps its date window in the portal process: it
loads the window once, appends newly available days, and drops days that roll
out of the window. Explicit historical date ranges are queried on demand.
The dashboard polls the latest window but fetches a selected historical range
only when that range changes.

Daily measurements come from `weather`. Date matching supports both ISO dates
and YYYYMMDD integer representations.
Each restaurant URL combines that restaurant's live predictions with shared
weather data in a seven-day planner, and uses the range endpoint for its
past-forecast filters and accuracy summary. Past forecasts includes a chart
comparing predicted and actual daily orders over the selected date range,
with weekday labels and weekend highlighting. Its linked weather panels show
the min/mean/max temperature, precipitation, sunshine and cloud cover for each
day. ECharts is vendored locally and served by Flask, so the browser needs no
external chart-library network access. The minified ESM file is stored gzipped
to stay within Kubernetes ConfigMap size limits and served as a JavaScript
module with gzip content encoding. The history API returns orders as
`predicted_orders` and `actual_orders`, and weather as `min_temp`, `mean_temp`,
`max_temp`, `precipitation` (mm), `sunshine` (hours), and `cloud_cover`
(oktas); unavailable weather fields remain empty. Each weather panel can be
toggled independently above the chart.

The cloud-cover helper and latest-history cache are covered by focused tests.
Run `npm test` and `python -m unittest discover -s tests -p 'test_*.py'` from
`services/portal-backend`.
The page links navigate between the two restaurant URLs; neither page combines
the restaurants' predictions.

Use **Clear live data** on the dashboard to ignore messages already present in
Kafka and wait for new ones. This does not start or rewind the stream producer:
publish a new weather forecast to trigger fresh Spark predictions. The button
does not delete historical records or clear the database. Expand **Latest Kafka
message** on the dashboard to inspect the most recently consumed, successfully
decoded message, its topic, partition, offset, and Kafka timestamp.

## Kafka settings

The consumer reads `weather-london` (observations), `weather-predictions-london` (forecast batches), and `predictions` (Spark sales estimates) at `kafka:9092`. Override with `WEATHER_TOPIC`, `WEATHER_FORECAST_TOPIC`, `PREDICTIONS_TOPIC`, and `KAFKA_BOOTSTRAP_SERVERS`.
It uses the `portal-backend` consumer group with offset commits disabled, so a
process restart starts from the earliest Kafka records again. Use the dashboard
reset action when you want to skip existing records and wait for new events.

Weather and predictions use the writer schema ID in the Confluent Avro header. The portal fetches each schema from `KAFKA_SCHEMA_REGISTRY_URL` (default `http://kafka-schema-registry:8081`). If Spark is configured to write raw predictions, set `PREDICTIONS_SCHEMA_ID` to an empty string in both services. The manifest reads it from Spark's ConfigMap and mounts the shared schema. For local raw decoding, point `PREDICTIONS_SCHEMA_FILE` at [the prediction schema](../spark/app/schemas/prediction.avsc).

Spark predictions identify the restaurant, target date and scoring time. The outlook shows the most recently scored estimate for each restaurant and target date in the current weather outlook. Overlapping forecasts can therefore show an estimate from a previous issue until a newer score arrives.

## Editing the dashboard

The dashboard uses Vue 3 with browser ES modules.

Run Flask as described above and refresh the browser after editing.
