$ErrorActionPreference = 'Stop'
$namespace = if ($env:NAMESPACE) { $env:NAMESPACE } else { 'bd-gr-06' }

Push-Location $PSScriptRoot
try {
    $databaseSecret = kubectl get secret portal-postgresql-credentials -n $namespace -o name --ignore-not-found
    if ($LASTEXITCODE -ne 0) {
        throw "Could not check PostgreSQL credentials Secret ($LASTEXITCODE)"
    }
    if (-not $databaseSecret) {
        throw "Create Secret portal-postgresql-credentials in namespace $namespace before deploying; see README.md"
    }

    # Keep kubectl output in a native pipeline so PowerShell cannot corrupt UTF-8.
    kubectl create configmap portal-backend-files `
        --from-file=app.py `
        --from-file=requirements.txt `
        --from-file=static `
        --from-file=static/components `
        --from-file=static/vendor `
        -n $namespace `
        --dry-run=client -o yaml | kubectl apply --server-side --force-conflicts -n $namespace -f -
    if ($LASTEXITCODE -ne 0) {
        throw "ConfigMap apply failed ($LASTEXITCODE)"
    }

    kubectl apply -n $namespace -f portal-backend.yaml
    if ($LASTEXITCODE -ne 0) {
        throw "Manifest apply failed ($LASTEXITCODE)"
    }

    kubectl rollout restart -n $namespace deployment/portal-backend
    if ($LASTEXITCODE -ne 0) {
        throw "Deployment restart failed ($LASTEXITCODE)"
    }

    kubectl rollout status -n $namespace deployment/portal-backend --timeout=10m
    if ($LASTEXITCODE -ne 0) {
        throw "Deployment rollout failed ($LASTEXITCODE)"
    }
}
finally {
    Pop-Location
}
