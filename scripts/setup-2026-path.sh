#!/usr/bin/env bash
# xcratch-st: serve the old editor at https://xcratch.699.jp/2026/ as well
#
# Adds a `/2026` path to the existing xcratch.699.jp CloudFront distribution.
# It is a copy of the default behavior (same origin = the old server, same
# cache and header settings) plus a function that strips the /2026 prefix, so
# /2026/ shows what / shows today. Nothing else changes: /, /st, /st2, /ext/
# and /share are not touched, and the old server needs no change.
# This is the first step of moving the old editor away from /.
# Safe to re-run: every step is idempotent and only adds things.
#
#   bash scripts/setup-2026-path.sh
#
# Roll back: remove the `/2026` and `/2026/*` behaviors from the distribution.
#
# Requires: aws CLI (CloudFront permissions) and python3.
set -euo pipefail

DIST=EANHMK3G5XXI4                      # xcratch.699.jp
PUBLIC_ORIGIN=https://xcratch.699.jp
FUNC_NAME=xcratch-2026-path
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "== 1) CloudFront Function: strip the /2026 prefix"
if aws cloudfront describe-function --name "$FUNC_NAME" >/dev/null 2>&1; then
    ETAG=$(aws cloudfront describe-function --name "$FUNC_NAME" --query ETag --output text)
    ETAG=$(aws cloudfront update-function --name "$FUNC_NAME" \
        --function-config Comment="xcratch.699.jp/2026 -> old editor",Runtime=cloudfront-js-2.0 \
        --function-code "fileb://$SCRIPT_DIR/2026-path-cloudfront-function.js" --if-match "$ETAG" --query ETag --output text)
else
    ETAG=$(aws cloudfront create-function --name "$FUNC_NAME" \
        --function-config Comment="xcratch.699.jp/2026 -> old editor",Runtime=cloudfront-js-2.0 \
        --function-code "fileb://$SCRIPT_DIR/2026-path-cloudfront-function.js" --query ETag --output text)
fi
FARN=$(aws cloudfront publish-function --name "$FUNC_NAME" --if-match "$ETAG" \
    --query FunctionSummary.FunctionMetadata.FunctionARN --output text)
echo "FARN=$FARN"
LIVE_ETAG=$(aws cloudfront describe-function --name "$FUNC_NAME" --query ETag --output text)
test_fn() {
    printf '{"version":"1.0","context":{"eventType":"viewer-request"},"viewer":{"ip":"1.1.1.1"},"request":{"method":"GET","uri":"%s","querystring":{"bpa":{"value":"2"}},"headers":{},"cookies":{}}}' "$1" > "$WORK/ev.json"
    aws cloudfront test-function --name "$FUNC_NAME" --if-match "$LIVE_ETAG" --stage LIVE \
        --event-object "fileb://$WORK/ev.json" --query 'TestResult.FunctionOutput' --output text | head -c 300
    echo
}
echo "test /2026            (-> 301 /2026/?bpa=2):  $(test_fn /2026)"
echo "test /2026/           (-> uri /):             $(test_fn /2026/)"
echo "test /2026/player     (-> uri /player):       $(test_fn /2026/player)"
echo "test /2026/static/x.y (-> uri /static/x.y):   $(test_fn /2026/static/x.y)"

echo "== 2) Distribution $DIST: behaviors /2026, /2026/*"
aws cloudfront get-distribution-config --id "$DIST" --output json > "$WORK/dist.json"
DIST_ETAG=$(python3 - "$WORK/dist.json" "$WORK/dist-new.json" "$FARN" <<'PYEOF'
import copy, json, sys
src, dst, farn = sys.argv[1:4]
doc = json.load(open(src))
cfg = doc['DistributionConfig']

# Behaviors: an exact copy of the default one (origin, policies, methods, TTLs),
# with only the path pattern and the viewer-request function set.
def behavior(pattern):
    b = copy.deepcopy(cfg['DefaultCacheBehavior'])
    items = [i for i in b.get('FunctionAssociations', {}).get('Items', [])
             if i['EventType'] != 'viewer-request']
    items.append({'FunctionARN': farn, 'EventType': 'viewer-request'})
    b['PathPattern'] = pattern
    b['FunctionAssociations'] = {'Quantity': len(items), 'Items': items}
    return b

patterns = ['/2026', '/2026/*']
behaviors = cfg.setdefault('CacheBehaviors', {'Quantity': 0})
items = [b for b in behaviors.get('Items', []) if b['PathPattern'] not in patterns]
items += [behavior(p) for p in patterns]
behaviors['Items'] = items
behaviors['Quantity'] = len(items)

json.dump(cfg, open(dst, 'w'))
print(doc['ETag'])
PYEOF
)
aws cloudfront update-distribution --id "$DIST" --if-match "$DIST_ETAG" \
    --distribution-config "file://$WORK/dist-new.json" --query Distribution.Status --output text

echo "== waiting for the distribution to deploy (a few minutes)"
aws cloudfront wait distribution-deployed --id "$DIST"

echo "== check"
echo "/2026        : $(curl -s -o /dev/null -w '%{http_code} -> %{redirect_url}' "$PUBLIC_ORIGIN/2026")  (301 -> /2026/)"
echo "/2026/       : $(curl -s -o /dev/null -w '%{http_code} %{size_download}B' "$PUBLIC_ORIGIN/2026/")  (200, same size as / below)"
echo "/            : $(curl -s -o /dev/null -w '%{http_code} %{size_download}B' "$PUBLIC_ORIGIN/")  (old editor, must still be 200)"
echo "/2026/gui.js : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/2026/gui.js")  (200)"
echo "/2026/player : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/2026/player")  (200)"
echo "/st/         : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/st/")  (must still be 200)"
echo "/st2/        : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/st2/")  (must still be 200)"
echo "/ext/        : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/ext/?url=microbit-more/dist/microbitMore.mjs")  (must still be 200)"
echo "/share/e/<id>: $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/share/e/AbCdEfGhIjKlMnOp")  (must still be 302)"
echo "done: $PUBLIC_ORIGIN/2026/"
