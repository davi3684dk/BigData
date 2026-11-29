#!/bin/bash
set -euo pipefail
cd /tmp

DB="jdbc:postgresql://postgresql.bd-gr-06.svc.cluster.local:5432/bigdata"
OPTS="--connect $DB --username sqoop_writer --password-file file:///secrets/pg.pw"

# Move Sqoop's old jars aside so they don't clash with Hadoop's newer ones
mkdir -p /tmp/sqoop-lib-disabled
mv -f /usr/local/sqoop/lib/jackson-core-2*.jar \
      /usr/local/sqoop/lib/jackson-databind-2*.jar \
      /usr/local/sqoop/lib/jackson-annotations-2*.jar \
      /usr/local/sqoop/lib/commons-io-1*.jar \
      /tmp/sqoop-lib-disabled/ 2>/dev/null || true

AVRO_JARS="/usr/local/sqoop/lib/avro-1.8.1.jar:/usr/local/sqoop/lib/avro-mapred-1.8.1-hadoop2.jar"

load_new_files() {   # $1=HDFS dir  $2=staging table  $3=state file in HDFS
  hdfs dfs -cat "$3" > /tmp/done.txt 2>/dev/null || : > /tmp/done.txt
  mkdir -p /tmp/sqoop-gen
  rm -f /tmp/sqoop-gen/"$2".*
  sqoop codegen $OPTS --table "$2" --bindir /tmp/sqoop-gen --outdir /tmp/sqoop-gen

  for f in $(hdfs dfs -ls -C "$1" | grep '\.avro$'); do
    grep -qxF "$f" /tmp/done.txt && continue
    echo "Loading $f"
    sqoop eval $OPTS --query "TRUNCATE stg_orders_1, stg_orders_2"

    HADOOP_USER_CLASSPATH_FIRST=true \
    HADOOP_CLASSPATH="$AVRO_JARS:/tmp/sqoop-gen/$2.jar" \
    sqoop export -Dmapreduce.framework.name=local \
      -Dmapreduce.job.user.classpath.first=true $OPTS \
      --table "$2" --export-dir "$f" \
      --jar-file "/tmp/sqoop-gen/$2.jar" --class-name "$2" -m 1

    sqoop eval $OPTS --query "SELECT normalize_orders()"
    echo "$f" | hdfs dfs -appendToFile - "$3"
  done
}

load_new_files /historic/orders/restaurant-1 stg_orders_1 /state/sqoop/restaurant-1.txt
load_new_files /historic/orders/restaurant-2 stg_orders_2 /state/sqoop/restaurant-2.txt