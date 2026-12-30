#!/usr/bin/env bash
# xcratch-st: put the CloudFront Functions back on the /st and /share behaviors
# of the xcratch.699.jp distribution.
#
# The viewer-request functions that scripts/setup-st-path.sh and
# scripts/setup-share-path.sh attach can get dropped when the distribution is
# updated by something else. Without them /st/ answers 404 (the /st prefix is
# not removed) and the /share/e/<id> short URLs answer 403.
#
# This only sets FunctionAssociations on behaviors that already exist. It does
# not add or remove behaviors or origins, does not touch the functions' code,
# and changes nothing else. Safe to re-run.
#
#   bash scripts/setup-reattach-functions.sh          # show the plan, then apply
#   bash scripts/setup-reattach-functions.sh --dry-run # show the plan only
#
# Requires: aws CLI (CloudFront permissions) and python3.
set -euo pipefail

DIST=EANHMK3G5XXI4                      # xcratch.699.jp
PUBLIC_ORIGIN=https://xcratch.699.jp
DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

live_arn() {
    aws cloudfront describe-function --name "$1" --stage LIVE \
        --query FunctionSummary.FunctionMetadata.FunctionARN --output text
}
ST_ARN=$(live_arn xcratch-st-path)
SHARE_ARN=$(live_arn xcratch-share-path)
echo "xcratch-st-path    : $ST_ARN"
echo "xcratch-share-path : $SHARE_ARN"

aws cloudfront get-distribution-config --id "$DIST" --output json > "$WORK/dist.json"
RESULT=$(python3 - "$WORK/dist.json" "$WORK/dist-new.json" "$ST_ARN" "$SHARE_ARN" <<'EOF'
import json, sys
src, dst, st_arn, share_arn = sys.argv[1:5]
doc = json.load(open(src))
cfg = doc['DistributionConfig']
want = {
    '/st': st_arn, '/st/*': st_arn,
    '/share/api': share_arn, '/share/up': share_arn, '/share/*': share_arn,
}
changed = 0
found = set()
for b in cfg.get('CacheBehaviors', {}).get('Items', []):
    arn = want.get(b['PathPattern'])
    if not arn:
        continue
    found.add(b['PathPattern'])
    items = b.get('FunctionAssociations', {}).get('Items', [])
    now = [i['FunctionARN'] for i in items if i['EventType'] == 'viewer-request']
    if now == [arn]:
        print('  ok       %s' % b['PathPattern'], file=sys.stderr)
        continue
    # Keep associations of other event types, replace the viewer-request one.
    items = [i for i in items if i['EventType'] != 'viewer-request']
    items.append({'FunctionARN': arn, 'EventType': 'viewer-request'})
    b['FunctionAssociations'] = {'Quantity': len(items), 'Items': items}
    changed += 1
    print('  attach   %s  (was: %s)' % (b['PathPattern'], now or 'none'), file=sys.stderr)
for p in sorted(set(want) - found):
    print('  MISSING  %s  (behavior not found; run the setup script for it)' % p, file=sys.stderr)
json.dump(cfg, open(dst, 'w'))
print('%d %s' % (changed, doc['ETag']))
EOF
)
CHANGED=${RESULT%% *}
DIST_ETAG=${RESULT##* }

if [ "$CHANGED" = "0" ]; then
    echo "nothing to change"
elif [ "$DRY_RUN" = "1" ]; then
    echo "dry run: $CHANGED behavior(s) would be updated"
    exit 0
else
    aws cloudfront update-distribution --id "$DIST" --if-match "$DIST_ETAG" \
        --distribution-config "file://$WORK/dist-new.json" --query Distribution.Status --output text
    echo "== waiting for the distribution to deploy (a few minutes)"
    aws cloudfront wait distribution-deployed --id "$DIST"
fi

echo "== check"
echo "/st           : $(curl -s -o /dev/null -w '%{http_code} -> %{redirect_url}' "$PUBLIC_ORIGIN/st")  (301 -> /st/)"
echo "/st/          : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/st/")  (200)"
echo "/share/e/<id> : $(curl -s -o /dev/null -w '%{http_code} -> %{redirect_url}' "$PUBLIC_ORIGIN/share/e/AbCdEfGhIjKlMnOp?bpa=2")  (302 to the editor)"
echo "/             : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/")  (old editor, 200)"
echo "/ext/         : $(curl -s -o /dev/null -w '%{http_code}' "$PUBLIC_ORIGIN/ext/?url=microbit-more/dist/microbitMore.mjs")  (200)"
