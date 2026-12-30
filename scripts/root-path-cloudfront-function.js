// xcratch-akadako: CloudFront Function (viewer-request) for https://xcratch.699.jp/
//
//   /player        ->  origin request for /player.html (the old server had this alias)
//   /st2           ->  301 /            (query string kept)
//   /st2/<path>    ->  301 /<path>      (query string kept)
//   anything else  ->  forwarded as it is
//
// The origin is the GitHub Pages site of this repository, which serves the
// editor at its root. /st2 was where this editor was tried before it moved to
// /; the redirect keeps old links and bookmarks working (the browser keeps the
// #fragment). Attached to the default behavior of the xcratch.699.jp
// distribution by scripts/setup-root-path.sh.
function handler(event) {
    var request = event.request;
    var uri = request.uri;
    if (uri === '/player') {
        request.uri = '/player.html';
        return request;
    }
    if (uri === '/st2' || uri.indexOf('/st2/') === 0) {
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
                location: {value: (uri.substring(4) || '/') + (parts.length ? '?' + parts.join('&') : '')}
            }
        };
    }
    return request;
}
