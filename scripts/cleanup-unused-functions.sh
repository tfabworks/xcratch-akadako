#!/usr/bin/env bash
# xcratch-akadako: delete the CloudFront Functions that nothing uses any more.
#
#   xcratch-st2-path          /st2 on the gh-pages of xcratch-st (until 2026-12-30)
#   xcratch-akadako-st2-path  /st2 on this repository's site (until the switch
#                             of / on 2026-12-31; /st2 is now a redirect made by
#                             xcratch-akadako-root-path)
#
# A function is deleted only when no behavior of any distribution of this
# account refers to it; otherwise it is reported and left alone.
#
#   bash scripts/cleanup-unused-functions.sh --dry-run   # show, change nothing
#   bash scripts/cleanup-unused-functions.sh
#
# After this, `setup-root-path.sh --rollback <backup>` needs the function
# xcratch-akadako-st2-path again: run `bash scripts/setup-st2-path.sh` instead
# (it creates the function and the /st2 behaviors), or create the function
# first from scripts/akadako-st2-path-cloudfront-function.js.
#
# Requires: aws CLI (CloudFront permissions) and python3.
set -euo pipefail

FUNCS="xcratch-st2-path xcratch-akadako-st2-path"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

DRY=
case "${1:-}" in
    --dry-run) DRY=1 ;;
    "") ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
esac

echo "== 1) Which functions do the distributions use?"
aws cloudfront list-distributions --output json > "$WORK/dists.json"
python3 - "$WORK/dists.json" > "$WORK/used.txt" <<'EOF'
import json, sys
doc = json.load(open(sys.argv[1]))
for d in (doc.get('DistributionList') or {}).get('Items') or []:
    behaviors = [d['DefaultCacheBehavior']] + ((d.get('CacheBehaviors') or {}).get('Items') or [])
    for b in behaviors:
        for f in (b.get('FunctionAssociations') or {}).get('Items') or []:
            print(f['FunctionARN'].split('/')[-1], d['Id'], b.get('PathPattern', '(default)'))
EOF
sort -u "$WORK/used.txt"

echo "== 2) Delete the unused ones"
for NAME in $FUNCS; do
    if ! aws cloudfront describe-function --name "$NAME" > "$WORK/fn.json" 2>/dev/null; then
        echo "$NAME: not there (already deleted)"
        continue
    fi
    if grep -q "^$NAME " "$WORK/used.txt"; then
        echo "$NAME: STILL IN USE, left alone:"
        grep "^$NAME " "$WORK/used.txt"
        continue
    fi
    ETAG=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["ETag"])' "$WORK/fn.json")
    if [ -n "$DRY" ]; then
        echo "$NAME: unused, would be deleted"
    else
        aws cloudfront delete-function --name "$NAME" --if-match "$ETAG"
        echo "$NAME: deleted"
    fi
done

echo "== 3) Functions of this account now"
aws cloudfront list-functions --query 'FunctionList.Items[].Name' --output text

if [ -n "$DRY" ]; then echo "dry run: nothing was changed"; fi
