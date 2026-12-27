// DoggieDex recogniser: EfficientNet-Lite0 (ImageNet weights from timm, Apache-2.0), packed to 8 bit.
// Runs on the viewer's own device through TensorFlow.js. No picture leaves the page.
// see(source) -> {dog: 0..1, breeds: 125 shares in the order of BREEDS in index.html, print: 1280 numbers, unit length}
const LAYERS = [["stem",[32,3,3,3],0],["0.0.dw",[32,1,3,3],1120],["0.0.pl",[16,32,1,1],1664],["1.0.pw",[96,16,1,1],2304],["1.0.dw",[96,1,3,3],4608],["1.0.pl",[24,96,1,1],6240],["1.1.pw",[144,24,1,1],8736],["1.1.dw",[144,1,3,3],13344],["1.1.pl",[24,144,1,1],15792],["2.0.pw",[144,24,1,1],19440],["2.0.dw",[144,1,5,5],24048],["2.0.pl",[40,144,1,1],28800],["2.1.pw",[240,40,1,1],34880],["2.1.dw",[240,1,5,5],46400],["2.1.pl",[40,240,1,1],54320],["3.0.pw",[240,40,1,1],64240],["3.0.dw",[240,1,3,3],75760],["3.0.pl",[80,240,1,1],79840],["3.1.pw",[480,80,1,1],99680],["3.1.dw",[480,1,3,3],141920],["3.1.pl",[80,480,1,1],150080],["3.2.pw",[480,80,1,1],189120],["3.2.dw",[480,1,3,3],231360],["3.2.pl",[80,480,1,1],239520],["4.0.pw",[480,80,1,1],278560],["4.0.dw",[480,1,5,5],320800],["4.0.pl",[112,480,1,1],336640],["4.1.pw",[672,112,1,1],391296],["4.1.dw",[672,1,5,5],471936],["4.1.pl",[112,672,1,1],494112],["4.2.pw",[672,112,1,1],570272],["4.2.dw",[672,1,5,5],650912],["4.2.pl",[112,672,1,1],673088],["5.0.pw",[672,112,1,1],749248],["5.0.dw",[672,1,5,5],829888],["5.0.pl",[192,672,1,1],852064],["5.1.pw",[1152,192,1,1],982624],["5.1.dw",[1152,1,5,5],1213024],["5.1.pl",[192,1152,1,1],1251040],["5.2.pw",[1152,192,1,1],1473760],["5.2.dw",[1152,1,5,5],1704160],["5.2.pl",[192,1152,1,1],1742176],["5.3.pw",[1152,192,1,1],1964896],["5.3.dw",[1152,1,5,5],2195296],["5.3.pl",[192,1152,1,1],2233312],["6.0.pw",[1152,192,1,1],2456032],["6.0.dw",[1152,1,3,3],2686432],["6.0.pl",[320,1152,1,1],2706016],["head",[1280,320,1,1],3077216],["fc",[1000,1280],3497056]];
async function loadDogsight(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('model ' + res.status);
  const total = 4785000, parts = []; let got = 0;
  const rd = res.body.getReader();
  for (;;) { const {done, value} = await rd.read(); if (done) break; parts.push(value); got += value.length; onProgress?.(Math.min(1, got / total)); }
  const buf = new Uint8Array(got); let at = 0; for (const p of parts) { buf.set(p, at); at += p.length; }
  await tf.ready();
  const W = {};
  for (const [name, shape, off] of LAYERS) {
    const n = shape[0], per = shape.slice(1).reduce((a, b) => a * b, 1);
    const sc = new Float32Array(buf.buffer, off, n), bias = new Float32Array(buf.buffer, off + 4 * n, n), q = new Int8Array(buf.buffer, off + 8 * n, n * per);
    const w = new Float32Array(n * per);
    for (let i = 0; i < n; i++) for (let j = 0; j < per; j++) w[i * per + j] = q[i * per + j] * sc[i];
    const dw = name.endsWith('dw');
    W[name] = tf.tidy(() => {
      const t = tf.tensor(w, shape);
      // stored as out,in,h,w -> TF.js wants h,w,in,out (depthwise: h,w,ch,1)
      const k = shape.length === 2 ? t.transpose() : dw ? t.transpose([2, 3, 0, 1]) : t.transpose([2, 3, 1, 0]);
      return {k: tf.keep(k.clone()), b: tf.keep(tf.tensor1d(Float32Array.from(bias)))};
    });
  }
  const stride = {1: 2, 2: 2, 3: 2, 5: 2};
  const blocks = [...new Set(LAYERS.map(l => l[0]).filter(n => /^\d/.test(n)).map(n => n.slice(0, 3)))];
  const pt = (x, n, act) => { const y = tf.add(tf.conv2d(x, W[n].k, 1, 'valid'), W[n].b); return act ? tf.relu6(y) : y; };
  const cv = document.createElement('canvas'); cv.width = cv.height = 224;
  const cx = cv.getContext('2d', {willReadFrequently: true});
  return async function see(src, box) {
    const sw = src.videoWidth || src.naturalWidth || src.width, sh = src.videoHeight || src.naturalHeight || src.height;
    const s = Math.min(sw, sh), b = box || [(sw - s) / 2, (sh - s) / 2, s, s];
    cx.imageSmoothingQuality = 'high'; cx.drawImage(src, ...b, 0, 0, 224, 224);
    const [f, p] = tf.tidy(() => {
      let x = tf.browser.fromPixels(cv).toFloat().div(255).sub([.485, .456, .406]).div([.229, .224, .225]).expandDims(0);
      x = tf.relu6(tf.add(tf.conv2d(x, W.stem.k, 2, 1), W.stem.b));
      for (const n of blocks) {
        const inp = x, i = +n[0], st = n[2] === '0' ? stride[i] || 1 : 1;
        if (W[n + '.pw']) x = pt(x, n + '.pw', true);
        const d = W[n + '.dw'];
        x = tf.relu6(tf.add(tf.depthwiseConv2d(x, d.k, st, (d.k.shape[0] - 1) / 2), d.b));
        x = pt(x, n + '.pl', false);
        if (st === 1 && inp.shape[3] === x.shape[3]) x = x.add(inp);
      }
      const v = pt(x, 'head', true).mean([1, 2]);
      return [v, tf.softmax(tf.add(tf.matMul(v, W.fc.k), W.fc.b))];
    });
    const print = await f.data(), pr = await p.data(); f.dispose(); p.dispose();
    let n = 0, dog = 0; for (const x of print) n += x * x; n = Math.sqrt(n) || 1;
    for (let i = 0; i < print.length; i++) print[i] /= n;
    const breeds = pr.slice(151, 276); for (const x of breeds) dog += x;
    return {dog, breeds, print};
  };
}
