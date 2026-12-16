// Owner 17 Dec 2026: check-in and check-out need the phone's location. Older tests were written without it:
// this gives them a reading at the shop unless the test sets `lat` itself (also to undefined, to test "no location").
const Api = require(__dirname + '/../src/server/api.js');
if (!Api.__loc) {
  const handle = Api.handle;
  Api.handle = function (ctx, request) {
    if (request && (request.action === 'checkIn' || request.action === 'checkOut')) {
      const args = request.args || {};
      if (!('lat' in args)) request = Object.assign({}, request, { args: Object.assign({ lat: 29.15, lng: 75.72, accuracy: 10 }, args) });
    }
    return handle.call(this, ctx, request);
  };
  Api.__loc = true;
}
