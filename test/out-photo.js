require('./out-photo.js');
// Owner 25 Nov 2026: a check-out needs a photo. Tests written before that rule call 'checkOut'
// without one; this adds a small valid photo to those calls so they keep testing what they were
// written for. The new rule itself is tested in owner-rules-25nov.test.js (which does not load this).
const Api = require('../src/server/api.js');
if (!Api.__outPhoto) {
  const handle = Api.handle;
  Api.handle = function (ctx, request) {
    if (request && request.action === 'checkOut' && !(request.args && request.args.photo)) {
      request = Object.assign({}, request, { args: Object.assign({ photo: 'data:image/jpeg;base64,OUTPHOTO' }, request.args || {}) });
    }
    return handle.call(this, ctx, request);
  };
  Api.__outPhoto = true;
}
