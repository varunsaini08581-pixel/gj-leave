/**
 * Check-in / check-out photo: taken INSIDE the app, no gallery upload. Owner 5 Dec 2026: a SELFIE with the
 * front camera, any way up (before: back camera, landscape, taken by another person or a tripod). A stamp is drawn on the photo like a "GPS camera" app.
 * GJCamera.capture(opts) -> Promise<{ photo, thumb, dress, lat, lng, accuracy }>
 * opts: { name, deviceShort, serverOffsetMs, shopPoint, demo, dressCheck, label, position: { lat, lng, accuracy, at } }
 */
(function () {
  'use strict';
  var PHOTO_W = 1920, THUMB_W = 480, PHOTO_MAX = 880000; // characters: the server accepts up to 900,000

  function el(tag, style, text) { var e = document.createElement(tag); if (style) e.style.cssText = style; if (text) e.textContent = text; return e; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function stampTime(ms) { var d = new Date(ms + 19800000); return pad(d.getUTCDate()) + '-' + pad(d.getUTCMonth() + 1) + '-' + d.getUTCFullYear() + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()) + ' IST'; }
  function distance(a, b) {
    var R = 6371000, t = Math.PI / 180, dLat = (b.lat - a.lat) * t, dLng = (b.lng - a.lng) * t;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return Math.round(2 * R * Math.asin(Math.sqrt(x)));
  }
  function locate() {
    return new Promise(function (ok) {
      if (!navigator.geolocation) return ok(null);
      navigator.geolocation.getCurrentPosition(function (p) { ok({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }); }, function () { ok(null); },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
    });
  }
  function openCamera(demo) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error('This browser cannot open the camera.'));
    // Owner 5 Dec 2026: a selfie with the front camera (before: back camera only, taken by another person or a tripod).
    return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'user' }, width: { ideal: 1920 }, height: { ideal: 1080 } } }).catch(function (e) {
      if (demo) return navigator.mediaDevices.getUserMedia({ audio: false, video: true }); // demo on a laptop only
      if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) throw new Error('Camera permission is off. Allow the camera for this app in the phone settings.');
      throw new Error('The camera could not be opened. Close other apps that use the camera and try again.');
    });
  }

  /**
   * Owner 7 Dec 2026: the photo is always the camera preview frame. The "real still" (ImageCapture.takePhoto) gave
   * a completely black photo with the front camera on some Android phones, so it is not used any more.
   */
  function still(video) { return Promise.resolve(video); }

  /** Average brightness (0-255) of a picture, from a tiny copy. Used to never send a black photo. */
  function brightness(src) {
    try {
      var c = document.createElement('canvas'); c.width = 24; c.height = 24;
      var x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, 24, 24);
      var d = x.getImageData(0, 0, 24, 24).data, sum = 0;
      for (var i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      return sum / (d.length / 4);
    } catch (e) { return 255; } // cannot measure: do not block
  }
  var DARK = 8; // a picture this dark is black: the camera had not started, or the lens is covered

  function capture(opts) {
    return new Promise(function (resolve, reject) {
      var wrap = el('div', 'position:fixed;inset:0;background:#000;z-index:50;display:flex;flex-direction:column;color:#fff;font:15px system-ui,sans-serif');
      var stage = el('div', 'position:relative;flex:1;display:flex;align-items:center;justify-content:center;overflow:hidden');
      var video = el('video', 'max-width:100%;max-height:100%;transform:scaleX(-1)'); // a mirror, like every selfie camera; the photo itself is not mirrored
      // Bug fix (18 Dec 2026): this line had slipped into the comment above. Without it an iPhone plays the camera picture in its own full-screen player.
      video.setAttribute('playsinline', ''); video.muted = true; video.autoplay = true;
      var guide = el('div', 'position:absolute;inset:6%;border:2px dashed rgba(255,255,255,.75);border-radius:10px;pointer-events:none');
      var figure = el('div', 'position:absolute;left:50%;top:14%;width:38%;height:44%;transform:translateX(-50%);border:2px solid rgba(255,255,255,.7);border-radius:50%;pointer-events:none'); // the face
      var hint = el('div', 'padding:10px 14px;text-align:center;background:#14213d', '');
      var bar = el('div', 'display:flex;gap:10px;padding:12px;background:#14213d;padding-bottom:calc(12px + env(safe-area-inset-bottom))');
      var cancel = el('button', 'flex:1;min-height:52px;border:0;border-radius:12px;font:inherit;font-weight:700;background:#e7ebf3;color:#14213d', 'Cancel');
      var shoot = el('button', 'flex:2;min-height:52px;border:0;border-radius:12px;font:inherit;font-weight:700;background:#2563eb;color:#fff', 'Take photo');
      stage.appendChild(video); stage.appendChild(guide); stage.appendChild(figure); bar.appendChild(cancel); bar.appendChild(shoot);
      wrap.appendChild(hint); wrap.appendChild(stage); wrap.appendChild(bar); document.body.appendChild(wrap);
      // The location found just before the camera opened (opts.position): used when it is at most 30 s old (the same limit as below);
      // otherwise the phone is asked again, and if it gives none this time, that position is still used (before: the photo had to be taken again).
      var known = opts.position && typeof opts.position.lat === 'number' ? opts.position : null;
      var where = known && Date.now() - known.at < 30000 ? Promise.resolve(known) : locate().then(function (p) { return p || known; });
      var stream = null, timer = null, done = false;

      function close() { done = true; clearInterval(timer); if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); wrap.remove(); }
      var shownAt = Date.now(), live = false;
      // Owner 7 Dec 2026: the button works only once the camera really shows a picture (not a black screen).
      function landscape() { return live; }
      function refresh() {
        if (reviewing) return;
        live = video.readyState >= 2 && video.videoWidth > 0 && brightness(video) > DARK;
        var ok = landscape();
        // The guide and the outline sit on the picture itself, not on the black bars beside it.
        var vr = video.getBoundingClientRect(), sr = stage.getBoundingClientRect();
        if (vr.width > 0 && vr.height > 0) {
          var x = vr.left - sr.left, y = vr.top - sr.top;
          guide.style.cssText += ';inset:auto;left:' + (x + vr.width * 0.04) + 'px;top:' + (y + vr.height * 0.05) + 'px;width:' + (vr.width * 0.92 - 4) + 'px;height:' + (vr.height * 0.90 - 4) + 'px';
          var fw = Math.min(vr.width * 0.42, vr.height * 0.34), fh = fw * 1.3;
          figure.style.cssText += ';transform:none;bottom:auto;left:' + (x + (vr.width - fw) / 2) + 'px;top:' + (y + vr.height * 0.12) + 'px;width:' + fw + 'px;height:' + fh + 'px';
        }
        shoot.disabled = !ok; shoot.style.opacity = ok ? '1' : '.45';
        hint.textContent = ok ? (opts.label === 'Check-out' ? 'Check-out selfie. ' : 'Check-in selfie. ') + opts.name + ': your face inside the oval, with the shop visible behind you.'
          : (Date.now() - shownAt > 6000 ? 'The camera picture is black. Wipe the front camera, move to the light, or close and open the app again.' : 'Starting the camera…');
      }
      cancel.onclick = function () { close(); reject(new Error((opts.label || 'Check-in') + ' photo cancelled.')); };
      shoot.onclick = function () {
        if (!landscape() || done) return;
        shoot.disabled = true; hint.textContent = 'Saving the photo…';
        var takenAt = Date.now() + (opts.serverOffsetMs || 0); // server time, never the phone clock
        var canvas, g, w, hgt;
        function grab(tries) {
          var sw = video.videoWidth, sh = video.videoHeight;
          var scale = Math.min(1, PHOTO_W / Math.max(sw, sh)); w = Math.round(sw * scale); hgt = Math.round(sh * scale);
          canvas = document.createElement('canvas'); canvas.width = w; canvas.height = hgt;
          g = canvas.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(video, 0, 0, w, hgt);
          if (brightness(canvas) > DARK) return Promise.resolve();
          if (tries <= 0) return Promise.reject(Object.assign(new Error('dark'), { dark: true }));
          return new Promise(function (ok) { setTimeout(ok, 400); }).then(function () { return grab(tries - 1); });
        }
        grab(4).then(function () {
          var dressJob = opts.dressCheck && window.GJDress ? window.GJDress.check(canvas, 12000) : Promise.resolve(null);
          return Promise.all([where, dressJob]);
        }).then(function (r) {
          var pos = r[0], dress = r[1];
          // The small picture for "Today at GJ" is made from the clean photo, with its own short stamp that stays readable.
          var tw = hgt > w ? 360 : THUMB_W; var t = document.createElement('canvas'); t.width = tw; t.height = Math.round(hgt * tw / w);
          var tg = t.getContext('2d'); tg.imageSmoothingQuality = 'high'; tg.drawImage(canvas, 0, 0, t.width, t.height);
          var tf = 13; tg.fillStyle = 'rgba(0,0,0,.62)'; tg.fillRect(0, t.height - tf * 1.8, t.width, tf * 1.8);
          tg.fillStyle = '#fff'; tg.font = '700 ' + tf + 'px system-ui, sans-serif'; tg.textBaseline = 'top'; tg.fillText((opts.label === 'Check-out' ? 'OUT · ' : '') + opts.name + ' · ' + stampTime(takenAt).slice(11, 16) + ' IST', 6, t.height - tf * 1.8 + tf * 0.4);
          var lines = ['GJ Leave · ' + (opts.label || 'Check-in') + ' · ' + opts.name + ' · ' + stampTime(takenAt) + ' (server time)',
            pos ? 'Location ' + pos.lat.toFixed(5) + ', ' + pos.lng.toFixed(5) + ' ±' + pos.accuracy + ' m' + (opts.shopPoint ? ' · ' + distance(opts.shopPoint, pos) + ' m from shop' : '') : 'Location: not given by this phone (Location off or not allowed)',
            'Device ' + (opts.deviceShort || '----')];
          var fs = Math.max(18, Math.round(hgt / 26)), boxH = fs * 1.35 * lines.length + fs * 0.7;
          g.font = '700 ' + fs + 'px system-ui, sans-serif';
          while (fs > 12 && Math.max.apply(null, lines.map(function (x) { return g.measureText(x).width; })) > w - fs * 1.2) { fs -= 1; g.font = '700 ' + fs + 'px system-ui, sans-serif'; boxH = fs * 1.35 * lines.length + fs * 0.7; }
          g.fillStyle = 'rgba(0,0,0,.7)'; g.fillRect(0, hgt - boxH, w, boxH);
          g.fillStyle = '#fff'; g.textBaseline = 'top';
          lines.forEach(function (x, i) { g.fillText(x, fs * 0.6, hgt - boxH + fs * 0.35 + i * fs * 1.35); });
          var photo = '', qs = [0.9, 0.82, 0.74, 0.65, 0.55];
          for (var qi = 0; qi < qs.length && (!photo || photo.length > PHOTO_MAX); qi++) photo = canvas.toDataURL('image/jpeg', qs[qi]);
          if (photo.length > PHOTO_MAX) { // a very detailed picture: a little smaller, still sharp
            var c2 = document.createElement('canvas'); c2.width = Math.round(w * 0.75); c2.height = Math.round(hgt * 0.75);
            var g2 = c2.getContext('2d'); g2.imageSmoothingQuality = 'high'; g2.drawImage(canvas, 0, 0, c2.width, c2.height); photo = c2.toDataURL('image/jpeg', 0.7);
          }
          var thumb = '', tq = [0.8, 0.7, 0.6, 0.5, 0.4, 0.3];
          for (var ti = 0; ti < tq.length && (!thumb || thumb.length > 42000); ti++) thumb = t.toDataURL('image/jpeg', tq[ti]); // must fit in one Sheet cell
          var out = { photo: photo, thumb: thumb, dress: dress || undefined };
          if (pos) { out.lat = pos.lat; out.lng = pos.lng; out.accuracy = pos.accuracy; }
          review(out);
        }).catch(function (e) {
          if (e && e.dark) { shoot.disabled = false; hint.textContent = 'The photo came out black. Wipe the front camera, move to the light and take it again.'; return; }
          close(); reject(e);
        });
      };
      // Owner 7 Dec 2026: the person sees the photo before it is sent, and can take it again.
      var reviewing = false;
      function review(out) {
        reviewing = true;
        var pane = el('div', 'position:absolute;inset:0;background:#000;display:flex;align-items:center;justify-content:center');
        var pic = el('img', 'max-width:100%;max-height:100%;object-fit:contain'); pic.src = out.photo; pane.appendChild(pic);
        stage.appendChild(pane);
        hint.textContent = 'Check the photo: your face and the shop must be clear. Not clear? Take it again.';
        var retake = el('button', 'flex:1;min-height:52px;border:0;border-radius:12px;font:inherit;font-weight:700;background:#e7ebf3;color:#14213d', 'Retake');
        var use = el('button', 'flex:2;min-height:52px;border:0;border-radius:12px;font:inherit;font-weight:700;background:#16a34a;color:#fff', 'Use this photo');
        cancel.style.display = 'none'; shoot.style.display = 'none'; bar.appendChild(retake); bar.appendChild(use);
        retake.onclick = function () { pane.remove(); retake.remove(); use.remove(); cancel.style.display = ''; shoot.style.display = ''; shoot.disabled = false; reviewing = false; refresh(); };
        use.onclick = function () { close(); resolve(out); };
      }
      openCamera(opts.demo).then(function (s) {
        if (done) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
        stream = s; video.srcObject = s;
        // Owner 7 Dec 2026: start the picture ourselves. Some phones (battery saver, data saver) do not start a
        // camera preview by themselves, which left a black preview and a black photo.
        var kick = function () { var pr = video.play(); if (pr && pr.catch) pr.catch(function () { /* tried again below */ }); };
        video.onloadedmetadata = kick; kick();
        refresh(); timer = setInterval(function () { if (video.paused && !reviewing) kick(); refresh(); }, 400);
      }).catch(function (e) { close(); reject(e); });
    });
  }

  window.GJCamera = { capture: capture };
})();
