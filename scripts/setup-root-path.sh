#!/usr/bin/env bash
# xcratch-akadako: serve this editor at https://xcratch.699.jp/
#
# Switches the DEFAULT behavior of the xcratch.699.jp CloudFront distribution
# from the old server to the GitHub Pages site of this repository, and removes
# the `/st2` behaviors (the function redirects /st2/... to /...).
#
#   before: /      -> old server (old editor)      /st2/ -> this editor
#   after : /      -> this editor                  /st2/ -> 301 /
#           /2026/ -> old server (old editor), /st/, /ext/, /share, /connect,
#                     /dx and /agai are not touched.
#
# The default behavior serves every host name of the distribution, so the
# other aliases show this editor too.
# Run scripts/setup-2026-path.sh and scripts/setup-st2-path.sh first (done).
#
#   bash scripts/setup-root-path.sh --dry-run      # show what would change, change nothing
#   bash scripts/setup-root-path.sh                # switch
#   bash scripts/setup-root-path.sh --rollback <backup.json>
#
# The switch saves the distribution config it replaces to
# ~/xcratch-cloudfront-backup-<time>.json; --rollback puts that config back
# (the old editor at /, this editor at /st2/).
# Browsers that opened the old editor before show it once more after the
# switch (its service worker), then update themselves.
#
# Requires: aws CLI (CloudFront permissions) and python3.
set -euo pipefail

DIST=EANHMK3G5XXI4                      # xcratch.699.jp
PUBLIC_ORIGIN=https://xcratch.699.jp
ORIGIN_ID=github-pages-xcratch-akadako  # added by setup-st2-path.sh
PAGES_URL=https://tfabworks.github.io/xcratch-akadako
FUNC_NAME=xcratch-akadako-root-path
CACHE_POLICY=658327ea-f89d-4fab-a63d-7e88639e58f6   # Managed-CachingOptimized (honors max-age=600 from Pages)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

MODE=switch
BACKUP=
case "${1:-}" in
    --dry-run) MODE=dry-run ;;
    --rollback) MODE=rollback; BACKUP="${2:?usage: --rollback <backup.json>}" ;;
    "") ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
esac

check() {
    echo "== check"
    echo "/            : $(curl -s -o /dev/null -w '%{http_code} %{size_download}B' "$PUBLIC_ORIGIN/")"
    echo "/preload     : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/preload/preload.json")  (200 = this editor, 404 = old editor)"
    echo "/player      : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/player")  (200)"
    echo "/st2/?bpa=2  : $(curl -s -o /dev/null -w '%{http_code} -> %{redirect_url}' "$PUBLIC_ORIGIN/st2/?bpa=2")"
    echo "/2026/       : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/2026/")  (old editor, 200)"
    echo "/2026/player : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/2026/player")  (200)"
    echo "/st/         : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/st/")  (200)"
    echo "/ext/        : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/ext/?url=microbit-more/dist/microbitMore.mjs")  (200)"
    echo "/share/e/<id>: $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/share/e/AbCdEfGhIjKlMnOp")  (302)"
}

if [ "$MODE" = rollback ]; then
    echo "== rollback to $BACKUP"
    DIST_ETAG=$(aws cloudfront get-distribution-config --id "$DIST" --query ETag --output text)
    aws cloudfront update-distribution --id "$DIST" --if-match "$DIST_ETAG" \
        --distribution-config "file://$BACKUP" --query Distribution.Status --output text
    echo "== waiting for the distribution to deploy (a few minutes)"
    aws cloudfront wait distribution-deployed --id "$DIST"
    check
    exit 0
fi

echo "== 0) the GitHub Pages site and /2026/ must be up"
PAGES_CODE=$(curl -s -o /dev/null -w '%{http_code}' "$PAGES_URL/preload/preload.json")
OLD_CODE=$(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/2026/")
echo "$PAGES_URL/preload/preload.json : $PAGES_CODE"
echo "$PUBLIC_ORIGIN/2026/ : $OLD_CODE"
test "$PAGES_CODE" = 200
test "$OLD_CODE" = 200

aws cloudfront get-distribution-config --id "$DIST" --output json > "$WORK/dist.json"

if [ "$MODE" = dry-run ]; then
    FARN="(arn of $FUNC_NAME, created by the real run)"
else
    echo "== 1) CloudFront Function: /player, /st2 -> /"
    if aws cloudfront describe-function --name "$FUNC_NAME" >/dev/null 2>&1; then
        ETAG=$(aws cloudfront describe-function --name "$FUNC_NAME" --query ETag --output text)
        ETAG=$(aws cloudfront update-function --name "$FUNC_NAME" \
            --function-config Comment="xcratch.699.jp/ -> xcratch-akadako Pages",Runtime=cloudfront-js-2.0 \
            --function-code "fileb://$SCRIPT_DIR/root-path-cloudfront-function.js" --if-match "$ETAG" --query ETag --output text)
    else
        ETAG=$(aws cloudfront create-function --name "$FUNC_NAME" \
            --function-config Comment="xcratch.699.jp/ -> xcratch-akadako Pages",Runtime=cloudfront-js-2.0 \
            --function-code "fileb://$SCRIPT_DIR/root-path-cloudfront-function.js" --query ETag --output text)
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
    echo "test /                (-> uri /):                $(test_fn /)"
    echo "test /gui.js          (-> uri /gui.js):          $(test_fn /gui.js)"
    echo "test /player          (-> uri /player.html):     $(test_fn /player)"
    echo "test /st2             (-> 301 /?bpa=2):          $(test_fn /st2)"
    echo "test /st2/            (-> 301 /?bpa=2):          $(test_fn /st2/)"
    echo "test /st2/player.html (-> 301 /player.html?..):  $(test_fn /st2/player.html)"
fi

echo "== 2) Distribution $DIST: default behavior -> $ORIGIN_ID, remove /st2"
DIST_ETAG=$(python3 - "$WORK/dist.json" "$WORK/dist-new.json" "$WORK/dist-old.json" "$ORIGIN_ID" "$CACHE_POLICY" "$FARN" <<'PYEOF'
import json, sys
src, dst, old, origin_id, cache_policy, farn = sys.argv[1:7]
doc = json.load(open(src))
cfg = doc['DistributionConfig']
json.dump(cfg, open(old, 'w'))

def note(text):
    sys.stderr.write(text + '\n')

if not any(o['Id'] == origin_id for o in cfg['Origins']['Items']):
    sys.exit('origin %s not found: run scripts/setup-st2-path.sh first' % origin_id)
behaviors = cfg.setdefault('CacheBehaviors', {'Quantity': 0})
patterns = [b['PathPattern'] for b in behaviors.get('Items', [])]
for needed in ('/2026', '/2026/*', '/ext/*'):
    if needed not in patterns:
        sys.exit('behavior %s not found: the old editor / the proxy would be lost' % needed)

# Default behavior: a plain cached static site, the same as /st2 was.
# No origin request policy (the Host header must be the Pages host, not the
# viewer's) and no response headers policy (same headers as GitHub Pages).
d = cfg['DefaultCacheBehavior']
note('default behavior before: origin=%s policy=%s functions=%s' % (
    d.get('TargetOriginId'), d.get('CachePolicyId', '(legacy settings)'),
    [i['FunctionARN'].split('/')[-1] for i in d.get('FunctionAssociations', {}).get('Items', [])]))
for k in ('OriginRequestPolicyId', 'ResponseHeadersPolicyId', 'RealtimeLogConfigArn',
          'ForwardedValues', 'MinTTL', 'DefaultTTL', 'MaxTTL'):
    d.pop(k, None)
d.update({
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
note('default behavior after : origin=%s policy=%s functions=[xcratch-akadako-root-path]' % (origin_id, cache_policy))

removed = [p for p in patterns if p in ('/st2', '/st2/*')]
items = [b for b in behaviors.get('Items', []) if b['PathPattern'] not in ('/st2', '/st2/*')]
behaviors['Items'] = items
behaviors['Quantity'] = len(items)
if not items:
    behaviors.pop('Items', None)
note('behaviors removed      : %s' % (removed or 'none'))
note('behaviors kept         : %s' % [b['PathPattern'] for b in items])
note('host names (all get this editor at /): %s' % cfg.get('Aliases', {}).get('Items', []))

json.dump(cfg, open(dst, 'w'))
print(doc['ETag'])
PYEOF
)

if [ "$MODE" = dry-run ]; then
    echo "dry run: nothing was changed"
    exit 0
fi

BACKUP="$HOME/xcratch-cloudfront-backup-$(date +%Y%m%d-%H%M%S).json"
cp "$WORK/dist-old.json" "$BACKUP"
echo "backup of the current config: $BACKUP"
echo "roll back with: bash scripts/setup-root-path.sh --rollback $BACKUP"

aws cloudfront update-distribution --id "$DIST" --if-match "$DIST_ETAG" \
    --distribution-config "file://$WORK/dist-new.json" --query Distribution.Status --output text

echo "== waiting for the distribution to deploy (a few minutes)"
aws cloudfront wait distribution-deployed --id "$DIST"

echo "== invalidate the cache of / (the old editor's files have the same names)"
aws cloudfront create-invalidation --distribution-id "$DIST" --paths '/*' --query Invalidation.Status --output text

check
echo "done: $PUBLIC_ORIGIN/"
