#!/bin/bash
# Mirrors historical/<folder>/*.csv to /landing/<folder>/ on HDFS.
set -euo pipefail
cd "$(dirname "$0")"

NS="${NS:-bd-gr-06}"
POD=hdfs-cli
CONTAINER=hadoop
shopt -s nullglob

hdfs_exec() {
    echo "Executing command"
    kubectl exec -n "$NS" -c "$CONTAINER" "$POD" -- "$@"
}

put_file() {
    echo "Uploading $1 -> $2"
    kubectl exec -i -n "$NS" -c "$CONTAINER" "$POD" -- hdfs dfs -put -f - "$2" < "$1"
}

stray=(historical/*.csv)
if [[ ${#stray[@]} -gt 0 ]]; then
    echo "Move these into a subfolder of historical/ (orders, weather, holidays): ${stray[*]}" >&2
    exit 1
fi

files=(historical/*/*.csv)
if [[ ${#files[@]} -eq 0 ]]; then
    echo "No CSV files found in historical/<folder>/" >&2
    exit 1
fi

for f in "${files[@]}"; do
    dst="/landing/${f#historical/}"
    hdfs_exec hdfs dfs -mkdir -p "$(dirname "$dst")"
    put_file "$f" "$dst"
done

echo "Done. Contents of /landing:"
hdfs_exec hdfs dfs -ls -R -h /landing
