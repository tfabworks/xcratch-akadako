// xcratch-akadako: CloudFront Function (viewer-request) for https://xcratch.699.jp/st2/
//
//   /st2        ->  301 /st2/ (query string kept)
//   /st2/<path> ->  origin request for /<path>
//
// The origin is the GitHub Pages site of this repository
// (tfabworks.github.io, origin path /xcratch-akadako), which serves the editor
// at its root, so the /st2 prefix is stripped before the request is forwarded.
// Attached to the `/st2` and `/st2/*` behaviors of the xcratch.699.jp
// distribution by scripts/setup-st2-path.sh.
function handler(event) {
    var request = event.request;
    var uri = request.uri;
    if (uri === '/st2') {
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
                location: {value: '/st2/' + (parts.length ? '?' + parts.join('&') : '')}
            }
        };
    }
    if (uri.indexOf('/st2/') === 0) {
        request.uri = uri.substring(4);
    }
    return request;
}
