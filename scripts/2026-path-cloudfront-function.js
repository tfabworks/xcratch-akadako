// xcratch-st: CloudFront Function (viewer-request) for https://xcratch.699.jp/2026/
//
//   /2026        ->  301 /2026/ (query string kept)
//   /2026/<path> ->  origin request for /<path>
//
// /2026/ is the old editor: the same files the old server serves at /. The
// /2026 prefix is stripped and the request goes to the same origin with the
// same settings as the default behavior, so the old server needs no change
// (its `/player` alias works as /2026/player too). The old editor refers to
// its files with relative paths, so it runs under a directory.
// Attached to the `/2026` and `/2026/*` behaviors of the xcratch.699.jp
// distribution by scripts/setup-2026-path.sh.
function handler(event) {
    var request = event.request;
    var uri = request.uri;
    if (uri === '/2026') {
        var qs = request.querystring;
        var parts = [];
        for (var key in qs) {
            var entry = qs[key];
            var values = entry.multiValue ? entry.multiValue : [entry];
            for (var i = 0; i < values.length; i++) {
                parts.push(values[i].value === '' ? key : key + '=' + values[i].value);
            }
        }
        return {
            statusCode: 301,
            statusDescription: 'Moved Permanently',
            headers: {
                location: {value: '/2026/' + (parts.length ? '?' + parts.join('&') : '')}
            }
        };
    }
    if (uri.indexOf('/2026/') === 0) {
        request.uri = uri.substring(5);
    }
    return request;
}
