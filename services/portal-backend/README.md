# Flask portal backend

One Flask process serves the dashboard and its JSON API on port 8080. A background Kafka consumer keeps the last received current-weather record and order prediction in memory. PostgreSQL supplies history on request.

## Deploy with Kafka in Kubernetes

No Docker build, image push, or Docker Hub pull is needed. The Deployment uses
the Spark image already cached on the cluster node, with image pulls disabled.
The deploy script publishes the Python source, requirements, and dashboard
assets as a ConfigMap. Dependencies are installed into a temporary pod
directory at startup, so the pod needs network access to the Python package
index.

```powershell
.\deploy.ps1
kubectl port-forward -n bd-gr-06 svc/portal-backend 8080:8080
```

On Linux or WSL with `kubectl` available in `PATH`, use the Bash script:

```bash
bash deploy.sh
kubectl port-forward -n bd-gr-06 svc/portal-backend 8080:8080
```

The script updates the ConfigMap, applies the Deployment and Service, and
restarts the pod so it reads the latest files. It defaults to namespace
`bd-gr-06`; set `NAMESPACE` to deploy alongside PostgreSQL and Kafka in another
namespace. The Spark image must already be cached on whichever node the pod is
scheduled to; `imagePullPolicy: Never` intentionally prevents registry pulls.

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
## Endpoints

| Request | Response |
| --- | --- |
| `GET /health` | HTTP process status |
| `GET /api/live` | Latest weather observation, last received prediction, and a live outlook containing the forecast issue, target days and matching restaurant predictions. |
| `GET /api/history/YYYY-MM-DD` | Weather observations and one comparison per restaurant with orders or predictions on that date |

The comparison counts distinct `order_number` values in `"restaurant-1"` and `"restaurant-2"` by order date. It matches those counts to restaurant IDs `1` and `2` in `prediction`. For multiple predictions on one target day, the query selects the greatest target timestamp, breaking ties by descending model version, predicted orders and predicted revenue. The response includes the selected model version and predicted revenue. The compatibility field `issued_at` is null because the table supplies only the target timestamp.

Daily measurements come from `weather`, keyed by an integer date in YYYYMMDD format.

## Kafka settings

The consumer reads `weather-london` (observations), `weather-predictions-london` (forecast batches), and `predictions` (Spark sales estimates) at `kafka:9092`. Override with `WEATHER_TOPIC`, `WEATHER_FORECAST_TOPIC`, `PREDICTIONS_TOPIC`, and `KAFKA_BOOTSTRAP_SERVERS`.

Weather and predictions use the writer schema ID in the Confluent Avro header. The portal fetches each schema from `KAFKA_SCHEMA_REGISTRY_URL` (default `http://kafka-schema-registry:8081`). If Spark is configured to write raw predictions, set `PREDICTIONS_SCHEMA_ID` to an empty string in both services. The manifest reads it from Spark's ConfigMap and mounts the shared schema. For local raw decoding, point `PREDICTIONS_SCHEMA_FILE` at [the prediction schema](../spark/app/schemas/prediction.avsc).

Spark predictions identify the restaurant, target date and scoring time. The outlook shows the most recently scored estimate for each restaurant and target date in the current weather outlook. Overlapping forecasts can therefore show an estimate from a previous issue until a newer score arrives.

## Editing the dashboard

The dashboard uses Vue 3 with browser ES modules.

Run Flask as described above and refresh the browser after editing.
