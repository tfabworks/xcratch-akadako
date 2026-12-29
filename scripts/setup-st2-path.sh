#!/usr/bin/env bash
# xcratch-st: serve the xcratch-st2 branch at https://xcratch.699.jp/st2/
#
# Adds a `/st2` path to the existing xcratch.699.jp CloudFront distribution,
# backed by the /st2/ directory of the GitHub Pages site
# (https://xcratch-st.699.jp/st2/). It reuses the origin which
# scripts/setup-st-path.sh added for /st, so run that one first (already done).
# /st, the old editor (/) and /ext/ are not touched. The share feature needs
# no change: the browser origin (https://xcratch.699.jp) is the same as /st.
# Safe to re-run: every step is idempotent and only adds things.
#
#   bash scripts/setup-st2-path.sh
#
# Roll back: remove the `/st2` and `/st2/*` behaviors from the distribution.
#
# Requires: aws CLI (CloudFront permissions) and python3.
set -euo pipefail

DIST=EANHMK3G5XXI4                      # xcratch.699.jp
PUBLIC_ORIGIN=https://xcratch.699.jp
ORIGIN_ID=github-pages-xcratch-st       # added by setup-st-path.sh
FUNC_NAME=xcratch-st2-path
CACHE_POLICY=658327ea-f89d-4fab-a63d-7e88639e58f6   # Managed-CachingOptimized (honors max-age=600 from Pages)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "== 1) CloudFront Function: redirect /st2 to /st2/"
if aws cloudfront describe-function --name "$FUNC_NAME" >/dev/null 2>&1; then
    ETAG=$(aws cloudfront describe-function --name "$FUNC_NAME" --query ETag --output text)
    ETAG=$(aws cloudfront update-function --name "$FUNC_NAME" \
        --function-config Comment="xcratch.699.jp/st2 -> GitHub Pages /st2/",Runtime=cloudfront-js-2.0 \
        --function-code "fileb://$SCRIPT_DIR/st2-path-cloudfront-function.js" --if-match "$ETAG" --query ETag --output text)
else
    ETAG=$(aws cloudfront create-function --name "$FUNC_NAME" \
        --function-config Comment="xcratch.699.jp/st2 -> GitHub Pages /st2/",Runtime=cloudfront-js-2.0 \
        --function-code "fileb://$SCRIPT_DIR/st2-path-cloudfront-function.js" --query ETag --output text)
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
echo "test /st2             (-> 301 /st2/?bpa=2):        $(test_fn /st2)"
echo "test /st2/            (-> uri /st2/):              $(test_fn /st2/)"
echo "test /st2/player.html (-> uri /st2/player.html):   $(test_fn /st2/player.html)"

echo "== 2) Distribution $DIST: behaviors /st2, /st2/*"
aws cloudfront get-distribution-config --id "$DIST" --output json > "$WORK/dist.json"
DIST_ETAG=$(python3 - "$WORK/dist.json" "$WORK/dist-new.json" "$ORIGIN_ID" "$CACHE_POLICY" "$FARN" <<'PYEOF'
import copy, json, sys
src, dst, origin_id, cache_policy, farn = sys.argv[1:6]
doc = json.load(open(src))
cfg = doc['DistributionConfig']

if not any(o['Id'] == origin_id for o in cfg['Origins']['Items']):
    sys.exit('origin %s not found: run scripts/setup-st-path.sh first' % origin_id)

# Behaviors: copy the default one, then make it a plain cached static site.
# No origin request policy (the Host header must be the Pages domain, not the
# viewer's) and no response headers policy (same headers as GitHub Pages).
def behavior(pattern):
    b = copy.deepcopy(cfg['DefaultCacheBehavior'])
    for k in ('OriginRequestPolicyId', 'ResponseHeadersPolicyId', 'RealtimeLogConfigArn',
              'ForwardedValues', 'MinTTL', 'DefaultTTL', 'MaxTTL'):
        b.pop(k, None)
    b.update({
        'PathPattern': pattern,
        'TargetOriginId': origin_id,
        'ViewerProtocolPolicy': 'redirect-to-https',
        'AllowedMethods': {'Quantity': 2, 'Items': ['HEAD', 'GET'],
                           'CachedMethods': {'Quantity': 2, 'Items': ['HEAD', 'GET']}},
        'Compress': True,
        'CachePolicyId': cache_policy,
        'LambdaFunctionAssociations': {'Quantity': 0},
        'FunctionAssociations': {'Quantity': 1, 'Items': [
            {'FunctionARN': farn, 'EventType': 'viewer-request'}]},
    })
    return b

patterns = ['/st2', '/st2/*']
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
echo "/st2   : $(curl -s -o /dev/null -w '%{http_code} -> %{redirect_url}' "$PUBLIC_ORIGIN/st2")"
echo "/st2/  : $(curl -s -o /dev/null -w '%{http_code} %{content_type}' "$PUBLIC_ORIGIN/st2/")  (404 until the xcratch-st2 branch is deployed)"
echo "preload: $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/st2/preload/preload.json")"
echo "/st/   : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/st/")  (current editor, must still be 200)"
echo "/      : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/")  (old editor, must still be 200)"
echo "/ext/  : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/ext/?url=microbit-more/dist/microbitMore.mjs")  (must still be 200)"
echo "done: $PUBLIC_ORIGIN/st2/"
