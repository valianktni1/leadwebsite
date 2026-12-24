#!/usr/bin/env bash
# Run on the Demo Studio host. Accept only a full release commit.
set -Eeuo pipefail
umask 077
rev=${1:?Pass the release commit}
[[ "$rev" =~ ^[a-f0-9]{40}$ ]] || exit 2
cd /mnt/apps/dockge/data/leadwebsites
svc=leadwebsites
cid=$(docker compose ps -q "$svc")
test -n "$cid"
old=$(docker inspect -f '{{.Image}}' "$cid")
tag=$(docker inspect -f '{{.Config.Image}}' "$cid")
[[ -n "$tag" && "$tag" != *@* && "$tag" != sha256:* ]]
test "$(docker image inspect -f '{{.Id}}' "$tag")" = "$old"
cfg=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/config"}}{{.Source}}{{end}}{{end}}' "$cid")
test "$cfg" = /mnt/apps/leadwebsite/config
file="$cfg/calculator-settings.json"
test -f "$file" && test ! -L "$file"
stamp=$(date +%Y%m%d-%H%M%S)-$$
dir="$cfg/calculator-releases/$stamp"
mkdir -p "$dir"
cp -p "$file" "$dir/before.json"
before="ivory-studio-backup:$stamp"
next="ivory-studio-calculator:$stamp"
docker tag "$old" "$before"
python3 - "$dir" <<'PY'
import json,sys
from pathlib import Path
d=Path(sys.argv[1])
s=json.loads((d/'before.json').read_bytes())
expected=dict(enabled=True,basePrice=19900,includedPages=3,extraPagePrice=7500,monthlyHosting=1000,seoIncludedPages=3,seoExtraPagePrice=675,twoDiscount=10,threePlusDiscount=15,contactEmail='sales@ivorydigital.uk')
if any(s.get(k)!=v for k,v in expected.items()) or s.get('monthlySeo') not in [3500,5500]:
    raise SystemExit('Different price settings found. No changes applied.')
s['monthlySeo']=5500
(d/'after.json').write_text(json.dumps(s))
PY
cat > "$dir/rollback.sh" <<'ROLL'
#!/usr/bin/env bash
set -Eeuo pipefail
dir=$(cd "$(dirname "$0")" && pwd)
cd /mnt/apps/dockge/data/leadwebsites
file=/mnt/apps/leadwebsite/config/calculator-settings.json
cmp -s "$dir/after.json" "$file" || { echo "Settings changed. Check the private backup before rollback."; exit 1; }
cp -p "$dir/before.json" "$dir/restoring"
mv "$dir/restoring" "$file"
docker tag "$(cat "$dir/before-tag")" "$(cat "$dir/service-tag")"
docker compose up -d --no-deps --no-build --pull never --force-recreate leadwebsites
ROLL
echo "$tag" > "$dir/service-tag"
echo "$before" > "$dir/before-tag"
echo "Rollback after this update: bash $dir/rollback.sh"
echo "Building the calculator while the existing Studio stays online"
docker build --tag "$next" "https://github.com/valianktni1/leadwebsite.git#$rev"
docker run --rm --network none --read-only "$next" node --input-type=module -e '
 import {calculateQuote} from "./lib/calculator-math.mjs";
 import {readFileSync} from "node:fs";
 if(!readFileSync("public/admin.html","utf8").includes("public-enabled")||!readFileSync("public/app.js","utf8").includes("pwa-options"))process.exit(1);
 if(calculateQuote({basePrice:19900,includedPages:3,extraPagePrice:7500},4,1,false,true).monthly!==6175||!readFileSync("public/calculator.js","utf8").includes("ivq-link"))process.exit(1);'
test "$(docker compose ps -q "$svc")" = "$cid"
test "$(docker image inspect -f '{{.Id}}' "$tag")" = "$old"
cp -p "$file" "$dir/installing"
cat "$dir/after.json" > "$dir/installing"
cmp -s "$dir/before.json" "$file" || { echo "Settings changed during build. No update applied."; exit 1; }
mv "$dir/installing" "$file"
recover(){
 trap - ERR
 echo 'Update failed. Restoring previous Studio.'
 bash "$dir/rollback.sh"
 exit 1
}
trap recover ERR
docker tag "$next" "$tag"
docker compose up -d --no-deps --no-build --pull never --force-recreate "$svc"
for try in {1..40}; do
 if docker compose exec -T "$svc" node --input-type=module -e '
  const root="http://127.0.0.1:3000";
  if(!(await fetch(root+"/healthz")).ok)process.exit(1);
  const html=await (await fetch(root+"/website-calculator/")).text();
  if(!html.includes("ivq-link")||!/"monthlySeo":5500[,}]/.test(html))process.exit(1);' 2>/dev/null
 then
   echo 'Demo Studio healthy. Website build starts at £199 and optional SEO at £55 per month.'
   echo "Rollback: bash $dir/rollback.sh"
   exit 0
 fi
 sleep 2
done
recover
