// xcratch-st: CloudFront Function (viewer-request) for https://xcratch.699.jp/st2/
//
//   /st2        ->  301 /st2/ (query string kept)
//   /st2/<path> ->  forwarded as it is
//
// The origin is the GitHub Pages site (xcratch-st.699.jp), which serves the
// xcratch-st2 branch in its /st2/ directory, so the path is not rewritten.
// Without the redirect GitHub Pages would answer /st2 with a redirect to its
// own host name, which web filters at schools block. Attached to the `/st2`
// and `/st2/*` behaviors of the xcratch.699.jp distribution by
// scripts/setup-st2-path.sh.
function handler(event) {
    var request = event.request;
    if (request.uri === '/st2') {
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
    return request;
}
