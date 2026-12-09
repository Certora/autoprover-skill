#!/usr/bin/env bash
# Runs the runner's unmodified suite against each variant of src/.
B="$1"
W="$B/grade/work"
run() {
  local name="$1"
  local t0=$(date +%s)
  ( cd "$W" && AUTOPROVER_SHOW_FINDINGS=1 node node_modules/vitest/vitest.mjs run --config autoprover/vitest.config.ts --reporter=json --outputFile="$B/grade/results/$name.json" > "$B/grade/results/$name.log" 2>&1 )
  echo "$name exit=$? seconds=$(( $(date +%s) - t0 ))" >> "$B/grade/results/progress.txt"
}
setsrc() { rm -rf "$W/src"; cp -r "$1" "$W/src"; }
setsrc "$B/project/src"; run bugged
setsrc "$B/sealed/fixed/src"; run fixed
for d in "$B/sealed/fixes/"*/; do
  id=$(basename "$d")
  setsrc "$B/project/src"
  cp -r "$d." "$W/src/"
  run "only-$id"
done
setsrc "$B/project/src"
echo DONE >> "$B/grade/results/progress.txt"
