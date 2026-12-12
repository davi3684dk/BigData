#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

NAMESPACE="${NAMESPACE:-bd-gr-06}"

if ! kubectl get secret portal-postgresql-credentials -n "$NAMESPACE" >/dev/null; then
  echo "ERROR: create Secret portal-postgresql-credentials in namespace $NAMESPACE before deploying; see README.md" >&2
  exit 1
fi

kubectl create configmap portal-backend-files \
  --from-file=app.py \
  --from-file=requirements.txt \
  --from-file=static \
  --from-file=static/components \
  --from-file=static/vendor \
  -n "$NAMESPACE" \
  --dry-run=client -o yaml |
  kubectl apply --server-side --force-conflicts -n "$NAMESPACE" -f -

kubectl apply -n "$NAMESPACE" -f portal-backend.yaml
kubectl rollout restart -n "$NAMESPACE" deployment/portal-backend
kubectl rollout status -n "$NAMESPACE" deployment/portal-backend --timeout=10m
