/**
 * Snowfall — dependency-free snow for existing HTML elements.
 *
 * Load this file at the end of the page body, then run:
 *   const snow = createSnowfall({ selector: 'button, .ledge' })
 *
 * By default [data-snow] elements and the page bottom collect snow.
 * groundDepth sets the deeper bank in CSS pixels, limited on short screens.
 * Use groundDepth: 0 to turn off the floor. Surfaces start bare.
 * Set initialCover to a fraction between 0 and 1 to start with snow.
 * The default is a light background. Try color: '#ffffff' on a dark one.
 * snow.setDensity(1)      set the base snowfall and pile depth (0 to 5)
 * snow.setColor('#eff6ff') change the flakes in place for a dark theme
 * Use the amountCurve option to seed the very first frame with a saved curve.
 * snow.setAmountCurve({50: 15, 80: 60})  Whirl and snow amount in percent
 * Intensity 100% sets 90% snow. Manual snow amount goes up to 100%.
 * With no saved points the presets reach 50% snow at 35% Whirl.
 * The amount holds past the last point. For custom edit priority pass a
 * Map with the most recently adjusted point last.
 * snow.amountAt(50)       read the linked amount for a Whirl percentage
 * snow.setAmountCurve({}) restore the automatic snowfall profile
 * snow.setIntensity(0.5)  drive snowfall, crosswind, speed and accumulation together
 * Use createSnowfall({speed: 60}) to choose a starting fall speed.
 * snow.setSpeed(100)      set fall speed from 10 to 200 percent
 * snow.speed              selected speed, 60 by default, 100 for original calm speed
 * snow.setAmount(30)      temporarily change only the snow amount, in percent
 * snow.amount             current requested amount, including a manual adjustment
 * snow.intensity          selected intensity (0 to 1). Side wind starts at 0.35.
 * setWhirl and whirl remain available as aliases for setIntensity and intensity.
 * snow.setCover(0)        clear the caps, use 1 to refill them
 * snow.testGust()         send one narrow current across the window
 * snow.gust(-1)           sweep every pile to the left (-1) or right (1)
 * onGust is an optional callback. It receives the center and half extents
 * of the winding strip of air in page coordinates at gust onset, then null.
 * snow.pause() / snow.resume() / snow.paused
 * snow.refresh()          re-scan after inserting or removing targets
 * snow.destroy()          remove the canvas, observers and event listeners
 *
 * Snow on a target brushes off at any speed. The speed limits below
 * apply only to the airflow that moves flakes in flight.
 * Vertical touch pans scroll the page. Swipe sideways to brush, or hold
 * briefly in open space until the ring appears to drag in any direction.
 * During a brush only, the touch movement is reserved for snow. Set
 * touch: false to disable this or mark controls with data-snow-ignore.
 * The effect scrolls with the document. Fixed and sticky controls carry
 * their own pile canvas. Call refresh() after changing the page structure.
 */
(function () {
  'use strict';

  const TAU = Math.PI * 2;
  const WIND_START = 0.35;
  const MAX_AMOUNT = 90;
  const DEFAULT_SPEED = 60;
  // The weather curve was calibrated at 86% calm speed. Keep that
  // reference independent of the selected starting value.
  const CALM_REFERENCE = 86;
  const limitSpeed = value => clamp(value, 10, 200);
  const FADE_SPEED = 2450; // CSS pixels per second
  const FLICK_SPEED = 3000;
  const rand = (min, max) => min + Math.random() * (max - min);
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  function smoothstep(low, high, value) {
    const u = clamp((value - low) / (high - low), 0, 1);
    return u * u * (3 - 2 * u);
  }

  // Measure the upper arc so the snow hugs a rounded button at both ends.
  function radius(value, rect) {
    const n = parseFloat(value) || 0;
    const px = value.endsWith('%') ? n * rect.width / 100 : n;
    return Math.min(px, rect.height / 2, rect.width / 2);
  }

  function corner(r, x) {
    if (x >= r) return 0;
    return r - Math.sqrt(Math.max(0, r * r - (r - x) ** 2));
  }

  // One strip of snow per target. A column is about two pixels wide.
  // cap[] is its Steady profile, snow[] its current depth, base[] the support.
  class Bank {
    constructor(cover) {
      this.cover = cover;
      this.seed = Math.random() * TAU;
      this.tile = document.createElement('canvas');
      this.dirty = true;
      this.change = this.sincePaint = 0;
    }

    measure(rect, css, depth, scale) {
      const left = radius(css.borderTopLeftRadius, rect);
      const right = radius(css.borderTopRightRadius, rect);
      const width = rect.width - (left + right) * 0.47;
      this.x = rect.left + left * 0.47;
      this.y = rect.top;
      if (this.width === width && this.left === left && this.right === right &&
          this.scale === scale) return;

      this.width = width;
      this.left = left;
      this.right = right;
      this.scale = scale;
      const n = Math.max(3, Math.round(width / 2));
      const prev = this.snow, pending = this.pending;
      const full = this.cap;
      this.step = width / n;
      this.snow = new Float32Array(n);
      this.pending = new Float32Array(n);
      this.cap = new Float32Array(n);
      this.base = new Float32Array(n);

      for (let i = 0; i < n; i++) {
        const x = (i + 0.5) * this.step;
        const seed = this.seed;
        const edge = Math.min(x, width - x);
        const taper = Math.sqrt(Math.min(1, (edge + 0.3) / Math.min(width * 0.26, 22)));
        const ripple = 0.94 + Math.sin(x / 15 + seed) * 0.05 + Math.sin(x / 5 - seed) * 0.034;
        this.base[i] = 0.6 + corner(left, x + left * 0.47)
          + corner(right, width - x + right * 0.47);
        this.cap[i] = depth * taper * ripple;
        // Remap the remaining fraction, including any holes, on resize.
        const j = prev && Math.floor(i * prev.length / n);
        this.snow[i] = this.cap[i] * (prev ? prev[j] / full[j] : this.cover);
        if (pending) this.pending[i] = pending[j] * this.cap[i] / full[j];
      }
      this.bottom = Math.max(this.base[0], this.base[n - 1]);
      this.pad = Math.ceil(Math.max(depth + 8, Math.min(24, depth * 1.82) + 4));
      this.tile.width = Math.ceil((width + 16) * scale);
      this.tile.height = Math.ceil((this.pad + Math.max(left, right) * 0.17 + 10) * scale);
      this.dirty = true;
    }

    fill(fraction) {
      this.cover = fraction;
      if (!this.snow) return;
      this.pending.fill(0);
      this.settling = false;
      for (let i = 0; i < this.snow.length; i++) this.snow[i] = this.cap[i] * fraction;
      this.dirty = true;
    }

    // A light flurry lays down a thin dusting. Spread the same landing
    // over more columns and let it sink into place over several frames.
    deposit(i, amount, capacity, light) {
      const { cap, pending, snow } = this;
      if (snow[i] + pending[i] >= cap[i] * capacity - 0.003) return false;
      const spread = 1 + 1.4 * light;
      const half = Math.ceil(6 * spread);
      const volume = amount * (1 - 0.59 * light) / spread;
      for (let j = Math.max(0, i - half); j <= Math.min(i + half, snow.length - 1); j++) {
        const room = cap[j] * capacity - snow[j] - pending[j];
        const d = (j - i) / spread;
        if (room > 0) pending[j] += Math.min(room, volume * Math.exp(-0.081 * d * d));
      }
      this.settling = true;
      return true;
    }

    settle(dt, light) {
      const share = 1 - Math.exp(-dt / (0.13 + 0.34 * light));
      const { pending, snow } = this;
      this.settling = false;
      let largest = 0;
      for (let i = 0; i < snow.length; i++) {
        if (!pending[i]) continue;
        const part = pending[i] < 0.0007 ? pending[i] : pending[i] * share;
        snow[i] += part;
        pending[i] -= part;
        if (part > largest) largest = part;
        if (pending[i]) this.settling = true;
      }
      this.change += largest;
      this.sincePaint += dt;
      if (!this.settling) this.dirty = true;
    }

    // Physics runs every frame. Batch only tiny settling changes to the
    // cached image. Brushing, slumping, resizing and the last step paint now.
    render(near, paused) {
      if (!this.dirty) {
        if (!this.change) return;
        const delay = near ? 0.10 : 0.75;
        if (!paused && this.sincePaint < delay && (!near || this.change < 0.07)) return;
      }
      this.paint();
      this.change = this.sincePaint = 0;
    }

    // Cache the silhouette between landings, gusts and direct contact.
    paint() {
      // These small, infrequently repainted strips cost less as software
      // canvases in Chromium. Keep the large air and ground layers accelerated.
      const c = this.tile.getContext('2d', { willReadFrequently: true });
      const s = this.scale;
      c.setTransform(s, 0, 0, s, 8 * s, this.pad * s);
      c.clearRect(-8, -this.pad, this.tile.width / s, this.tile.height / s);
      const ridge = new Path2D();
      const frost = new Path2D();
      const { snow, base, step } = this;
      let start = 0;
      while (start < snow.length) {
        while (start < snow.length && snow[start] < 0.003) start++;
        if (start === snow.length) break;
        let end = start;
        while (end + 1 < snow.length && snow[end + 1] >= 0.003) end++;
        ridge.moveTo(start * step, base[start]);
        frost.moveTo(start * step, base[start]);
        for (let i = start; i <= end; i++) {
          const y = base[i] - snow[i];
          const next = i < end ? base[i + 1] - snow[i + 1] : base[i];
          const x = (i + 0.5) * step;
          ridge.quadraticCurveTo(x, y, x + step / 2, (y + next) / 2);
          frost.quadraticCurveTo(x, y, x + step / 2, (y + next) / 2);
        }
        ridge.lineTo((end + 1) * step, base[end]);
        for (let i = end; i >= start; i--) ridge.lineTo(i * step, base[i]);
        ridge.closePath();
        start = end + 1;
      }
      c.save();
      c.shadowColor = 'rgba(24, 36, 61, 0.42)';
      c.shadowOffsetY = 1.6 * s;
      c.shadowBlur = 3.1 * s;
      c.fillStyle = '#d4e1f6';
      c.fill(ridge);
      c.restore();
      c.save();
      c.clip(ridge);
      c.strokeStyle = 'rgba(249, 253, 255, 0.88)';
      c.lineWidth = 2.15;
      c.stroke(frost);
      c.restore();
      this.dirty = false;
    }
  }

  // One continuous height field along the document floor. Keep it in the
  // same scrolling layer as the page, independent of the air canvas window.
  class Ground extends Bank {
    constructor(scene, cover, zIndex) {
      super(cover);
      const tile = this.tile;
      tile.setAttribute('aria-hidden', 'true');
      tile.dataset.snowGround = '';
      tile.style.cssText = 'position:absolute;bottom:0;left:0;display:block;width:100%;max-width:none;max-height:none;pointer-events:none;margin:0;padding:0;border:0;';
      tile.style.zIndex = zIndex;
      scene.appendChild(tile);
    }

    measure(width, height, depth, scale) {
      this.x = 0;
      this.y = height;
      if (width === this.width && depth === this.depth && scale === this.scale) return;
      this.width = width;
      this.depth = depth;
      this.scale = scale;
      this.pad = Math.ceil(1.48 * depth + 3);
      const count = clamp(Math.ceil(width / 2), 4, 4096);
      const prev = this.snow, pending = this.pending, cap = this.cap;
      this.step = width / count;
      this.snow = new Float32Array(count);
      this.cap = new Float32Array(count);
      this.base = new Float32Array(count);
      this.pending = new Float32Array(count);

      // Broad wind-shaped slopes with a few smaller ridges. Remap the
      // existing surface, including brush marks, when the width changes.
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count;
        const x = t * width, a = this.seed;
        const shape = 0.75 + 0.12 * Math.cos(TAU * t + 0.44 * Math.sin(a))
          + 0.091 * Math.sin(x / 77 + a) + 0.051 * Math.sin(x / 36 - 2 * a)
          + 0.023 * Math.cos(x / 17 + 3 * a) + 0.009 * Math.sin(x / 8 + a);
        this.cap[i] = depth * shape;
        if (!prev) {
          this.snow[i] = this.cap[i] * this.cover;
          continue;
        }
        const u = clamp(t * prev.length - 0.5, 0, prev.length - 1);
        const j = Math.floor(u), k = Math.min(prev.length - 1, j + 1);
        const l = (1 - (u - j)) / cap[j], r = (u - j) / cap[k];
        this.snow[i] = this.cap[i] * (prev[j] * l + prev[k] * r);
        this.pending[i] = this.cap[i] * (pending[j] * l + pending[k] * r);
      }
      this.tile.width = Math.min(8192, Math.ceil(width * scale));
      this.tile.height = Math.ceil(this.pad * scale);
      this.tile.style.height = this.pad + 'px';
      this.dirty = true;
    }

    limit(capacity) {
      return 0.58 + 0.42 * capacity;
    }

    deposit(i, area, capacity, light) {
      const { snow, pending, cap, step } = this;
      const limit = this.limit(capacity);
      if (snow[i] + pending[i] >= cap[i] * limit) return;
      // The ground catches every falling grain. Spread each impact wide
      // enough that a light dusting can settle without leaving spikes.
      const sigma = 5 + 6 * light + (8 + 3 * light) * smoothstep(0, 3, snow[i]);
      const radius = Math.ceil(2.7 * sigma / step);
      const peak = area * (1 - 0.59 * light) / (2.49 * sigma);
      for (let j = Math.max(0, i - radius); j <= Math.min(i + radius, snow.length - 1); j++) {
        const room = limit * cap[j] - snow[j] - pending[j];
        const d = (j - i) * step / sigma;
        if (room > 0) pending[j] += Math.min(room, peak * Math.exp(-0.5 * d * d));
      }
      this.settling = true;
    }

    // A steep cut slumps only at its edges. Transfer excess snow to
    // adjacent columns in both directions, conserving the settled mass.
    easeEdges(dt) {
      const h = this.snow, slope = this.step * 0.72;
      const passes = Math.max(1, Math.ceil(dt * 120));
      const k = 1 - Math.exp(-74 * dt / passes);
      for (let pass = 0; pass < passes; pass++) {
        let moving = false;
        for (let i = 1; i < h.length; i++) {
          const d = h[i] - h[i - 1];
          if (Math.abs(d) <= slope + 0.008) continue;
          const part = k * (d - Math.sign(d) * slope);
          h[i - 1] += part;
          h[i] -= part;
          moving = true;
        }
        this.slumping = moving;
        if (!moving) break;
        this.dirty = true;
      }
    }

    paint() {
      const { tile, pad, snow, step, width } = this;
      const c = tile.getContext('2d');
      c.setTransform(tile.width / width, 0, 0, tile.height / pad, 0, tile.height);
      c.clearRect(0, -pad, width, pad);
      this.dirty = false;
      if (!snow.some(h => h > 0.001)) return;

      // Show a thin dusting at subpixel depths, fading into the true
      // outline once the first layer has covered the floor.
      const ridge = h => h + 0.68 * (1 - Math.exp(-5 * h)) * Math.exp(-0.9 * h);
      // Clip the shading and the soft lip to the actual colliding surface.
      // All layers open together wherever a stroke reaches the floor.
      c.beginPath();
      c.moveTo(-8, 8);
      c.lineTo(-8, -ridge(snow[0]));
      c.lineTo(0, -ridge(snow[0]));
      for (let i = 0; i < snow.length - 1; i++) {
        c.quadraticCurveTo((i + 0.5) * step, -ridge(snow[i]), (i + 1) * step, -ridge((snow[i] + snow[i + 1]) / 2));
      }
      c.lineTo(width, -ridge(snow[snow.length - 1]));
      c.lineTo(width + 8, -ridge(snow[snow.length - 1]));
      c.lineTo(width + 8, 8);
      c.closePath();
      const shade = c.createLinearGradient(0, -this.depth, 0, 0);
      shade.addColorStop(0, '#f4f9ff');
      shade.addColorStop(0.55, '#e2ecfc');
      shade.addColorStop(1, '#c2d4ef');
      c.save();
      c.shadowColor = 'rgba(57, 91, 143, 0.48)';
      c.shadowOffsetY = -0.75 * tile.height / pad;
      c.shadowBlur = 1.8 * tile.height / pad;
      c.fillStyle = shade;
      c.fill();
      c.restore();
      c.save();
      c.clip();
      c.strokeStyle = 'rgba(255,255,255,0.22)';
      c.lineWidth = 12;
      c.stroke();
      c.strokeStyle = 'rgba(236,245,255,0.60)';
      c.lineWidth = 3;
      c.stroke();
      c.restore();
    }
  }


  // Batch airborne snow into one stream of points. Piles keep their own
  // document-aligned 2D canvases. No texture atlas, worker or readback.
  function particleBatch(gl) {
    const program = gl.createProgram();
    function attach(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }

    attach(gl.VERTEX_SHADER, `#version 300 es
      layout(location=0) in vec4 bounds;
      layout(location=1) in vec4 style;
      uniform vec2 size;
      flat out vec4 box;
      flat out vec4 brush;
      void main() {
        box = bounds;
        brush = style;
        // A point whose center is outside the viewport is normally culled,
        // even if its rim or tail is still visible. Keep the true center in box.
        vec2 center = clamp(bounds.xy, vec2(.5), size-.5);
        gl_Position = vec4((center/size*2.-1.) * vec2(1.,-1.), 0., 1.);
        gl_PointSize = 2. * ceil(max(bounds.z,bounds.w) + 1.);
      }`);
    attach(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      flat in vec4 box;
      flat in vec4 brush;
      uniform vec2 size;
      uniform vec4 ink;
      uniform sampler2D halo;
      out vec4 pixel;

      // Four coverage samples at the same subpixel locations on every frame.
      // Small arcs flatten to 4, 8 or 16 sides at the canvas pixel scale.
      const vec4 dx = vec4(-.125, .375, -.375, .125);
      const vec4 dy = vec4(-.375, -.125, .125, .375);
      float circle(vec2 p, float r) {
        vec4 x = abs(p.x + dx), y = abs(p.y + dy);
        vec4 hi = max(x,y), lo = min(x,y);
        vec4 d = hi + lo * (r < .60355 ? 1. : .414213562);
        if (r > 2.10) {
          vec4 diagonal = (hi + lo + (hi - lo)*.198912367) * .707106781;
          d = max(hi + lo*.198912367, diagonal);
        }
        return dot(step(d, vec4(r)), vec4(.25));
      }

      void main() {
        vec2 p = vec2(gl_FragCoord.x, size.y-gl_FragCoord.y) - box.xy;
        float value = brush.z;
        int kind = int(brush.w);
        if (kind == 0) {
          pixel = ink * (circle(p, box.z) * value);
          return;
        }
        mat2 axes = mat2(brush.x, -brush.y, brush.y, brush.x);
        if (kind == 1) {
          pixel = texture(halo, (axes*p/box.zw)*.5+.5) * value;
          return;
        }

        vec4 u = p.x + dx, v = p.y + dy;
        vec4 x = (u*brush.x + v*brush.y)/box.z;
        vec4 y = abs(v*brush.x - u*brush.y)/box.w;
        vec4 mask;
        if (kind == 2) {
          mask = step(x*x + y*y, vec4(1.));
        } else {
          mask = step(x, vec4(0.)) * step(y, 1.+x);
        }
        pixel = ink * (dot(mask, vec4(.25)) * value);
      }`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const size = gl.getUniformLocation(program, 'size');
    const ink = gl.getUniformLocation(program, 'ink');
    const limit = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    // Each point has a center, two radii, a rotation, opacity and shape.
    // Shapes are ordinary snow (0), soft rim (1), ice core (2) and trail (3).
    const data = new Float32Array(4096 * 8);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.STREAM_DRAW);
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16);
    }
    let used = 0;
    function flush() {
      if (!used) return;
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, used);
      gl.drawArrays(gl.POINTS, 0, used / 8);
      used = 0;
    }
    return {
      resize(w, h) {
        if (w > limit[0] || h > limit[1] || gl.drawingBufferWidth !== w || gl.drawingBufferHeight !== h) return false;
        gl.viewport(0, 0, w, h);
        gl.uniform2f(size, w, h);
        return true;
      },
      tint(rgb, blur) {
        gl.uniform4f(ink, (rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, blur);
      },
      clear() { gl.clear(gl.COLOR_BUFFER_BIT) },
      add(x, y, a, b, cos, sin, value, kind) {
        if (used === data.length) flush();
        data[used++] = x;
        data[used++] = y;
        data[used++] = a;
        data[used++] = b;
        data[used++] = cos;
        data[used++] = sin;
        data[used++] = value;
        data[used++] = kind;
      },
      flush,
      dispose() {
        gl.deleteBuffer(buffer);
        gl.deleteTexture(texture);
        gl.deleteProgram(program);
      }
    };
  }

  window.createSnowfall = function createSnowfall({
    selector = '[data-snow]',
    density = 1,
    whirl = 0.5,
    speed = DEFAULT_SPEED,
    amountCurve = null,
    touch = true,
    onGust = null,
    depth = 4.4,
    groundDepth = 56,
    initialCover = 0,
    color = '#6f89b3',
    paused = window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    zIndex = 1000
  } = {}) {
    // The browser scrolls this layer together with the document, even
    // between animation frames. Only a padded window needs a large bitmap.
    const scene = document.createElement('div');
    scene.setAttribute('aria-hidden', 'true');
    scene.dataset.snowScene = '';
    scene.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;overflow:clip;display:block;margin:0;padding:0;border:0;box-sizing:border-box;user-select:none;';
    scene.style.zIndex = zIndex;
    let canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.dataset.snowAir = '';
    canvas.style.cssText = 'position:absolute;pointer-events:none;display:block;max-width:none;max-height:none;margin:0;border:0;padding:0;';
    scene.appendChild(canvas);
    let c = null, gl = null, batch = null, rgb = null;
    const banks = new Map(), pointers = new Map(), hosts = new Map();
    const visible = [], firstInRow = [], flakes = [], powder = [];
    const rowHeight = 32;
    // Each number represents one place in the incoming snow. When its
    // number falls outside the new budget, a flake finishes its flight.
    const occupied = new Uint8Array(14500);
    let nextSlot = 0, arrivals = 0, influx = 0;
    const events = new AbortController();
    const observer = new ResizeObserver(invalidate);
    let width = 0, height = 0, dpr = 0, target = 0, docHeight = 0, views = 1;
    let viewW = 0, viewH = 0, areaW = 0, areaH = 0;
    let left = 0, top = 0, band = 0, moved = true, measuredX = 0, measuredY = 0;
    let frame = 0, last = 0, layoutAt = 0, elapsed = 0, wind = 0;
    let reach = 124;
    let resized = true, destroyed = false, hasAir = false;
    density = clamp(density, 0, 5);
    whirl = clamp(Number(whirl) || 0, 0, 1);
    let currentWhirl = whirl;
    speed = Number.isFinite(speed) ? limitSpeed(speed) : DEFAULT_SPEED;
    let speedFactor = speed / CALM_REFERENCE;
    depth = clamp(depth, 1, 24);
    const maxDepth = Math.min(24, 1.82 * depth);
    let settling = density, points = [], manualAmount = null;
    let capacity = snowLimit();
    let packing = 1, windMatch = 0, light = 0, fallScale = 1;
    initialCover = clamp(initialCover, 0, 1);
    const ground = groundDepth > 0 ? new Ground(scene, initialCover, zIndex) : null;
    if (ground) ground.cover *= ground.limit(capacity);

    // One small CPU-backed sprite serves all the out-of-focus flakes.
    const blur = document.createElement('canvas');
    blur.width = blur.height = 48;
    function tint() {
      const b = blur.getContext('2d', { willReadFrequently: true });
      const halo = b.createRadialGradient(24, 24, 0, 24, 24, 24);
      halo.addColorStop(0, color);
      halo.addColorStop(1, 'transparent');
      b.clearRect(0, 0, 48, 48);
      b.fillStyle = halo;
      b.fillRect(0, 0, 48, 48);
      // Let the browser resolve CSS colors. Preserve translucent and
      // wide-gamut colors by using the original 2D renderer for them.
      b.fillStyle = color;
      const css = b.fillStyle;
      rgb = /^#[0-9a-f]{6}$/i.test(css) ? parseInt(css.slice(1), 16) : null;
      if (batch) {
        if (rgb === null) useCanvas2D();
        else batch.tint(rgb, blur);
      }
    }
    function setColor(value) {
      if (typeof value !== 'string' || !CSS.supports('color', value)) return;
      color = value;
      tint();
      schedule();
    }

    // Only landings can add snow. Changing intensity sets a new limit,
    // leaving existing piles and any brushed-out gaps intact.
    function snowLimit() {
      if (!settling) return 1;
      const base = 0.58 + 0.42 * Math.min(1, settling) + 0.48 * smoothstep(1, 3.5, settling);
      return Math.min(maxDepth / depth, base + 0.34 * smoothstep(0.5, 1, currentWhirl));
    }

    // Without edits, use the preset's natural increase in snowfall.
    function budget() {
      return Math.min(3800, 14500 / views, 10 * Math.max(40, viewW * viewH / 3060));
    }

    // All three presets pass through the same amount at wind onset.
    // The two curves meet with the same slope there. Preset offsets
    // vanish at the endpoints so they keep the same minimum and cap.
    function automatic(percent) {
      const knee = 100 * WIND_START;
      const start = 3.7, onset = 50;
      const scale = Math.min(1, density / 0.4);
      const preset = clamp((density - 1) / (density < 1 ? 0.6 : 2.5), -1, 1);
      const slope = (MAX_AMOUNT - onset) / (100 - knee);
      if (percent < knee) {
        const t = percent / knee;
        const bend = t * (1 - t);
        const endSlope = slope * knee / (onset - start);
        const rise = t + bend * (-0.58 * (1 - t) + (1 - endSlope) * t + 2.3 * preset * bend);
        return scale * (start + (onset - start) * rise);
      }
      const u = (percent - knee) / (100 - knee);
      const bend = u * (1 - u);
      const rise = u + (2.9 * preset - 0.55) * bend * bend;
      return scale * (onset + (MAX_AMOUNT - onset) * rise);
    }

    function amountAt(percent) {
      const x = clamp(percent, 0, 100);
      if (!points.length) return automatic(x);
      let i = 0;
      while (i < points.length && x > points[i][0]) i++;
      if (i === points.length) return points[i - 1][1];
      const [b, high] = points[i];
      if (b === x) return high;
      const [a, low] = i ? points[i - 1] : [0, Math.min(automatic(0), high)];
      return low + (high - low) * (x - a) / (b - a);
    }

    function setAmountCurve(edits = {}) {
      // Preserve a nondecreasing response. A new point flattens only
      // conflicting values. There is no hidden preset at the far end.
      const values = new Map();
      for (const [key, value] of edits instanceof Map ? edits : Object.entries(edits)) {
        const x = Number(key);
        if (!Number.isFinite(x) || x < 0 || x > 100 || !Number.isFinite(value)) continue;
        const y = clamp(value, 0, MAX_AMOUNT);
        for (const [at, v] of values) {
          if (at < x && v > y || at > x && v < y) values.set(at, y);
        }
        values.set(x, y);
      }
      manualAmount = null;
      points = [...values].sort((a, b) => a[0] - b[0]);
      population();
      if (!paused) schedule();
    }

    function population() {
      const area = Math.max(1, viewW * viewH);
      views = Math.min(6, width * height / area);
      const x = currentWhirl * 100;
      const amount = manualAmount ?? amountAt(x);
      // Measure sparse deposits against the preset's normal packing.
      const base = automatic(Math.max(50, x));
      settling = base ? Math.min(3.5, density * amount / base) : amount / 10;
      capacity = snowLimit();
      // More flakes land at lower wind speeds. Keep individual deposits
      // fine until the strong wind is carrying most of the snow past.
      const dust = (1 - smoothstep(0.52, 1, currentWhirl)) * Math.max(0, amount - 8);
      packing = 1 / ((1.08 + 0.32 * settling) * (1 + 0.033 * dust));
      light = (1 - smoothstep(0.13, 1.18, settling)) * (1 - smoothstep(0.45, 0.90, currentWhirl));
      windMatch = smoothstep(0.50, 0.82, currentWhirl);
      // Ease back to the original speed as the crosswind builds.
      fallScale = (CALM_REFERENCE + (100 - CALM_REFERENCE) * smoothstep(WIND_START, 0.50, currentWhirl)) / 100;
      target = Math.round(budget() * views * amount / 100);
    }

    // Ordinary caps belong to the page. A fixed header, sticky element or
    // inner scroll pane carries its own caps, so compositor scrolling keeps
    // working when JavaScript is busy. Never reposition the target itself.
    function findHost(el) {
      let parent = null;
      for (let node = el; node && node !== document.body; node = node.parentElement) {
        const css = getComputedStyle(node);
        const attached = css.position === 'fixed' || css.position === 'sticky';
        const scrolls = node !== el && /(auto|scroll|overlay)/.test(css.overflowX + css.overflowY);
        if (attached || scrolls) return parent || node;
        if (!parent && node !== el && css.position !== 'static') parent = node;
      }
      return scene;
    }

    function release(bank) {
      bank.tile.remove();
      const host = bank.host;
      const saved = hosts.get(host);
      if (saved && --saved.uses === 0) {
        if (host.style.position === 'relative') host.style.position = saved.position;
        hosts.delete(host);
      }
      bank.host = null;
    }

    function mount(bank, host) {
      if (bank.host === host && bank.tile.parentNode === host) return;
      if (bank.host) release(bank);
      if (host !== scene) {
        const saved = hosts.get(host);
        if (saved) saved.uses++;
        else if (getComputedStyle(host).position === 'static') {
          hosts.set(host, { uses: 1, position: host.style.position });
          host.style.position = 'relative';
        }
      }
      const tile = bank.tile;
      tile.setAttribute('aria-hidden', 'true');
      tile.dataset.snowPile = '';
      tile.style.cssText = 'position:absolute;pointer-events:none;display:block;margin:0;border:none;padding:0;max-width:none;max-height:none;user-select:none;';
      tile.style.zIndex = zIndex;
      bank.host = host;
      host.appendChild(tile);
    }

    function sizeScene() {
      resized = false;
      // Exclude the old overlay when measuring a page that may have shrunk.
      scene.style.display = 'none';
      const root = document.documentElement;
      const vw = Math.max(1, root.clientWidth), vh = Math.max(1, root.clientHeight);
      const w = Math.max(vw, root.scrollWidth);
      docHeight = Math.max(vh, root.scrollHeight);
      const h = Math.min(docHeight, 5 * vh);
      scene.style.width = w + 'px';
      scene.style.height = docHeight + 'px';
      scene.style.left = scene.style.top = '0px';
      scene.style.display = 'block';
      const base = scene.getBoundingClientRect();
      scene.style.left = -(base.left + window.scrollX) + 'px';
      scene.style.top = -(base.top + window.scrollY) + 'px';

      // Keep the existing pixel density and simulation area. Only allocate
      // the air bitmap for the viewport plus a margin for compositor scroll.
      const baseW = Math.min(w, Math.ceil(vw * 1.5));
      const baseH = Math.min(docHeight, Math.ceil(vh * (docHeight <= 2.1 * vh ? 2.1 : 1.75)));
      const s = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(5000000 / (baseW * baseH)));
      const aw = Math.min(w, Math.ceil(vw * 1.28));
      const ah = Math.min(docHeight, Math.ceil(vh * 1.28));
      if (width && w !== width) {
        for (const f of flakes) f.x *= w / width;
      }
      if (height && h !== height && vw !== viewW) {
        for (const f of flakes) f.y = band + (f.y - band) * h / height;
      }
      width = w;
      height = h;
      viewW = vw;
      viewH = vh;
      if (ground) ground.measure(w, docHeight, Math.min(groundDepth, vh * 0.067),
        Math.min(window.devicePixelRatio || 1, 2));
      reach = clamp(Math.min(vw, vh) * 0.185, 96, 138);
      if (aw !== areaW || ah !== areaH || s !== dpr) {
        dpr = s;
        areaW = aw;
        areaH = ah;
        canvas.style.width = aw + 'px';
        canvas.style.height = ah + 'px';
      }
      population();
    }

    // WebGL is optional. A blocked or lost context must never stop the
    // animation or reset the simulation. A canvas cannot change context type.
    function useCanvas2D() {
      if (gl) {
        const previous = canvas;
        canvas = previous.cloneNode(false);
        previous.replaceWith(canvas);
        releaseBatch();
      }
      c = canvas.getContext('2d');
      c.setTransform(dpr, 0, 0, dpr, -left * dpr, -top * dpr);
    }

    function releaseBatch() {
      if (!gl) return;
      if (!gl.isContextLost()) {
        batch?.dispose();
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
      gl = batch = null;
    }

    function startRenderer() {
      if (rgb !== null && typeof WebGL2RenderingContext !== 'undefined') {
        try {
          gl = canvas.getContext('webgl2', {
            alpha: true, antialias: false, depth: false, stencil: false,
            powerPreference: 'low-power', failIfMajorPerformanceCaveat: true
          });
          // The largest stretched halo spans 56 device pixels with padding.
          if (gl && gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] >= 56) {
            batch = particleBatch(gl);
            if (batch) {
              batch.tint(rgb, blur);
              canvas.addEventListener('webglcontextlost', event => {
                if (destroyed || event.target !== canvas) return;
                useCanvas2D();
                schedule();
              }, { once: true, signal: events.signal });
              return;
            }
          }
        } catch { /* Continue with the 2D renderer if acceleration is blocked. */ }
      }
      useCanvas2D();
    }

    // Drop the large backing store after the final particle exits. Keep
    // the same element, position and CSS size so it can wake in place.
    function sizeAir() {
      const w = hasAir ? Math.round(areaW * dpr) : 1;
      const h = hasAir ? Math.round(areaH * dpr) : 1;
      const changed = canvas.width !== w || canvas.height !== h;
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const start = hasAir && !batch && !c;
      if (start) startRenderer();
      if (batch && (changed || start) && !batch.resize(w, h)) useCanvas2D();
      if (c) c.setTransform(dpr, 0, 0, dpr, -left * dpr, -top * dpr);
    }

    function placeWindow() {
      const x = window.scrollX, y = window.scrollY;
      measuredX = x;
      measuredY = y;
      // Recenter only near an edge. Small scrolls use exactly the same
      // raster coordinates, even at a fractional device pixel ratio.
      const ox = (areaW - viewW) / 2, oy = (areaH - viewH) / 2;
      const newLeft = clamp(Math.abs(x - left - ox) > ox / 2 ? Math.round(x - ox) : left, 0, width - areaW);
      const newTop = clamp(Math.abs(y - top - oy) > oy / 2 ? Math.round(y - oy) : top, 0, docHeight - areaH);
      if (left !== newLeft || top !== newTop || !canvas.style.top) {
        left = newLeft;
        top = newTop;
        canvas.style.left = left + 'px';
        canvas.style.top = top + 'px';
      }
      sizeAir();

      // On very long pages recycle only rows far outside the viewport.
      // Keep real document positions for nearby flakes and all loose powder.
      const next = clamp(Math.round(y / viewH - 2) * viewH, 0, docHeight - height);
      if (band !== next) {
        for (const f of flakes) {
          const turns = Math.floor((f.y - next + 10) / height);
          f.y -= turns * height;
          f.x = ((f.x + turns * 0.382 * width) % width + width) % width;
        }
        band = next;
      }
    }

    function measure() {
      const layout = resized || !moved;
      if (resized) sizeScene();
      placeWindow();
      moved = false;
      visible.length = 0;
      const scale = Math.min(2, window.devicePixelRatio || 1);
      for (const [el, bank] of banks) {
        if (layout || !bank.host) mount(bank, findHost(el));
        if (layout || bank.host !== scene || !bank.snow) {
          const rect = el.getBoundingClientRect();
          const css = getComputedStyle(el);
          const show = rect.width >= 5 && rect.height && css.visibility === 'visible'
            && Number(css.opacity) !== 0 && el.isConnected;
          if (!show) {
            bank.tile.style.display = 'none';
            bank.hidden = true;
            continue;
          }
          bank.hidden = false;
          bank.tile.style.display = 'block';
          bank.measure({ left: rect.left + measuredX, top: rect.top + measuredY,
            width: rect.width, height: rect.height }, css, depth, scale);
          const host = bank.host;
          let x = bank.x - 8, y = bank.y - bank.pad;
          if (host !== scene) {
            const r = host.getBoundingClientRect();
            x += host.scrollLeft - host.clientLeft - r.left - measuredX;
            y += host.scrollTop - host.clientTop - r.top - measuredY;
          }
          const style = bank.tile.style;
          style.left = x + 'px';
          style.top = y + 'px';
          style.width = bank.tile.width / scale + 'px';
          style.height = bank.tile.height / scale + 'px';
        }
        if (!bank.hidden && bank.y >= band - 8 && bank.y <= band + height + maxDepth) visible.push(bank);
      }
      visible.sort((a, b) => a.y - b.y);
      // Skip ledges completely above the start of a flake's swept path.
      // Entries point into the same sorted list to preserve impact order.
      let first = 0;
      firstInRow.length = Math.ceil(height / rowHeight) + 1;
      firstInRow[0] = 0; // Includes newly spawned snow just above the band.
      for (let row = 1; row < firstInRow.length; row++) {
        const y = band + row * rowHeight;
        while (first < visible.length && visible[first].y + visible[first].bottom < y) first++;
        firstInRow[row] = first;
      }
      if (ground && band + height >= docHeight - ground.pad) visible.push(ground);
    }

    function refresh() {
      if (destroyed) return;
      const found = new Set(document.querySelectorAll(selector));
      for (const [el, bank] of banks) {
        if (!found.has(el)) {
          observer.unobserve(el);
          release(bank);
          banks.delete(el);
        }
      }
      for (const el of found) {
        if (!banks.has(el)) {
          banks.set(el, new Bank(initialCover * capacity));
          observer.observe(el);
        }
      }
      invalidate();
    }

    // A flake keeps its size and depth for the entire crossing. The
    // foreground layers overtake the smaller grains in a strong gale.
    function fallSpeed(f, match, fast) {
      const gentle = 14.5 + 0.25 * f.cruise;
      const base = gentle + (f.cruise - gentle) * match;
      return base + (36 - 0.45 * f.cruise) * fast;
    }

    function spawn(f, scatter, side = false) {
      // Keep just a few flakes close to the camera. Map the rest onto
      // the entire depth range so no group piles up at the largest size.
      const foreground = 0.028 - 0.018 * storm.fast;
      let size;
      do {
        const z = Math.random();
        f.soft = z > 1 - foreground;
        size = f.soft ? rand(0, 0.92) : 0.92 * z / (1 - foreground);
        f.cruise = 16 + 56 * size + rand(-5, 6);
        f.speed = f.soft ? fallSpeed(f, windMatch, storm.fast) : f.cruise;
        // Faster flakes cross the border more frequently, so they also
        // need to enter more often to preserve a natural spread of sizes.
      } while (!scatter && Math.random() * 78 > (side ? 25 + 0.67 * f.speed : f.speed));
      // Scale only after sampling so the mix of sizes stays the same.
      f.speed *= fallScale;
      f.r = f.soft ? rand(4.4, 7.3) : 0.31 + 0.96 * (size / 0.92) ** 1.85;
      f.x = side ? -10 : rand(0, width);
      f.y = band + (scatter || side ? rand(-2, height) : -f.r - rand(0, 10));
      f.carryX = f.carryY = 0;
      f.vx = 0;
      f.vy = f.speed * speedFactor;
      f.airX = f.airY = 0;
      f.phase = rand(0, TAU);
      f.fromY = -Infinity;
      f.gale = storm.gale;
      f.fall = storm.fall;
      f.fast = storm.fast;
      f.match = windMatch;
      f.catchRate = storm.catchRate;
      f.retention = storm.retention;
      f.inertia = 0.67 + 0.47 * (1 + Math.cos(f.phase * 4)) + (f.soft ? 0.24 : 0);
      f.push = f.lift = 0;
      f.current = null;
      return f;
    }

    function addFlake(scatter, side) {
      const f = spawn({}, scatter, side);
      f.slot = nextSlot;
      occupied[nextSlot] = 1;
      flakes.push(f);
      do nextSlot++; while (occupied[nextSlot]);
    }

    function feedEdges(dt) {
      // Only the very first frame is seeded across the scene. After that
      // the density front travels through the page with the actual wind.
      if (nextSlot >= target) {
        arrivals = influx = 0;
        return;
      }
      const horizontal = storm.gale / (width + 20);
      const vertical = 42 * fallScale * speedFactor * (1 + storm.fall) / (height + 10);
      const flux = horizontal + vertical;
      const deficit = target - nextSlot;
      influx = Math.max(deficit, influx * Math.exp(-0.49 * flux * dt));
      arrivals += influx * 1.17 * flux * dt;
      while (arrivals >= 1 && nextSlot < target) {
        addFlake(false, Math.random() * flux < horizontal);
        arrivals--;
      }
    }

    // Track the wind a flake has already picked up. A change to the
    // sliders affects incoming air first. In-flight snow sheds momentum
    // gradually, with larger grains coasting farther than small ones.
    function coast(f, dt) {
      const easing = storm.gale < f.gale;
      const time = (easing ? 1.34 : 0.36) * f.inertia;
      const k = dt / (time + dt);
      f.gale += (storm.gale - f.gale) * k;
      f.fall += (storm.fall - f.fall) * k;
      f.fast += (storm.fast - f.fast) * k;
      f.match += (windMatch - f.match) * k;
      f.catchRate += (storm.catchRate - f.catchRate) * k;
      f.retention += (storm.retention - f.retention) * k;
      if (Math.abs(f.gale - storm.gale) < 0.015) {
        f.gale = storm.gale;
        f.fall = storm.fall;
        f.fast = storm.fast;
        f.match = windMatch;
        f.catchRate = storm.catchRate;
        f.retention = storm.retention;
      }
      f.speed = (f.soft ? fallSpeed(f, f.match, f.fast) : f.cruise) * fallScale;
    }

    // Dislodged grains have an initial upward kick, then air resistance
    // returns them to the same slow descent as the background snowfall.
    function lift(bank, i, fraction, vx, vy, fine = false) {
      const removed = bank.snow[i] * fraction;
      const y = bank.y + bank.base[i] - bank.snow[i];
      bank.pending[i] *= 1 - fraction;
      bank.snow[i] -= removed;
      if (ground && bank === ground) ground.slumping = true;
      bank.dirty = true;
      if (!frame && !hasAir && !paused) schedule();
      // Wind lifts fine powder more frequently than a hand sweep.
      const rate = bank === ground
        ? (fine ? 0.25 : Math.min(0.058, 1300 / (width * ground.depth)))
        : (fine ? 0.42 : 0.062);
      const count = Math.floor(removed * bank.step * rate + Math.random());
      const speed = Math.min(1, Math.hypot(vx, vy) / 850);
      for (let k = 0; k < count && powder.length < 1900; k++) {
        const z = Math.random();
        powder.push({
          x: bank.x + (i + Math.random()) * bank.step,
          y: y + Math.random() * removed,
          r: fine ? 0.28 + 0.53 * z : 0.34 + 0.87 * z,
          vx: clamp(vx * 0.17, -98, 98) + rand(-27, 27),
          vy: fine ? -rand(46, 86 + 42 * storm.strength) : -rand(34, 96) * (0.92 + speed ** 2 * 0.42) + clamp(vy * 0.08, -40, 15),
          phase: rand(0, TAU),
          speed: (24 + 44 * z) * fallScale,
          carryX: 0, carryY: 0,
          age: 0, fine, airX: 0, airY: 0,
          fromY: bank.y
        });
      }
    }

    function landingAmount(f) {
      return (0.51 + f.r * 1.04) * packing * Math.min(storm.retention, f.retention ?? 1);
    }

    function land(f, prevY, dx) {
      if (f.y < prevY || f.soft) return false;
      const row = clamp(Math.floor((prevY - band) / rowHeight), 0, firstInRow.length - 1);
      for (let j = firstInRow[row]; j < visible.length; j++) {
        const bank = visible[j];
        if (bank === ground || f.y + f.r < bank.y - maxDepth) break;
        // Flakes at other depths pass in front of this surface. Keep
        // that choice stable as a flake crosses a rounded edge.
        if (bank.y <= f.fromY + 2 || prevY > bank.y + bank.bottom) continue;
        const catchRate = Math.min(storm.catchRate, f.catchRate ?? 1);
        if ((f.phase + bank.seed) % TAU > catchRate * TAU) continue;
        // Test the path through the ridge so a fast flake cannot jump
        // across a small target between two animation frames.
        const steps = Math.max(1, Math.ceil(Math.abs(dx) / 5));
        for (let k = steps - 1; k >= 0; k--) {
          const t = k / steps;
          const x = f.x - dx * t - bank.x;
          if (x < 0 || x >= bank.width) continue;
          const i = Math.floor(x / bank.step);
          const base = bank.y + bank.base[i];
          if (prevY > base || f.y + f.r - (f.y - prevY) * t < base - bank.snow[i]) continue;
          if (bank.deposit(i, landingAmount(f), capacity, light)) return true;
        }
      }
      if (!ground || f.y + f.r < docHeight - ground.pad) return false;
      // Sweep through the ridge as well as the floor. A fast flake can
      // cross several columns in one frame, even on a narrow phone.
      const steps = Math.max(1, Math.ceil(Math.abs(dx) / ground.step));
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        const i = Math.floor((f.x - dx * (1 - t)) / ground.step);
        if (i < 0 || i >= ground.snow.length ||
            prevY + (f.y - prevY) * t + f.r < docHeight - ground.snow[i]) continue;
        // Blown powder may touch down again but cannot multiply the snow.
        if (f.fromY === -Infinity) {
          // A ledge impact covers about 12.35 CSS px in total (the sum
          // of its Gaussian weights times the 2 px column width). The
          // floor catches every flake, so weight by the same fraction
          // a ledge would catch before spreading it over a wider patch.
          const catchRate = Math.min(storm.catchRate, f.catchRate);
          const area = 12.35 * landingAmount(f) * catchRate;
          ground.deposit(i, area, capacity, light);
        }
        return true;
      }
      return false;
    }

    // Each flake glides into a turn, then picks up speed in the opposite
    // direction. Integrating a velocity lets the slider change the width
    // of the arcs without jumping to a new position or altering gravity.
    function whirlVelocity(f, time) {
      const phase = (f.phase / Math.PI + time * (0.15 + f.speed * 0.0035)) % 2;
      const u = phase % 1;
      const glide = smoothstep(0, 0.13, u) * (1 - u) * (1 - 0.38 * u);
      const peak = 64 + 1.62 * f.speed;
      // Let a pointer sweep take over, then ease back into the arc.
      const vx = f.vx + f.carryX, vy = f.vy - f.speed * speedFactor + f.carryY;
      const freedom = 1 / (1 + (vx * vx + vy * vy) / 12100);
      return (phase < 1 ? 1 : -1) * peak * glide * freedom;
    }

    // Wind moves through the document. Scrolling only changes the view.
    const storm = {
      travel: 0, strength: 0, gale: 0, fall: 0, turbulence: 0, catchRate: 0.60, retention: 1, fast: 0,
      front: null, testPending: false, quiet: 0, current: null, rest: 0
    };

    // A long, shallow stream in document coordinates. Width determines the
    // distance the gust travels. Its thickness stays local, even in portrait.
    function makeCurrent(fast, test) {
      const size = storm.size;
      const speed = Math.min(storm.gale, 410 * size);
      const narrow = 1 - smoothstep(410, 840, viewW);
      const half = Math.min(56, viewH * 0.068, 14 + viewW * 0.064) * rand(0.90, 1);
      const sway = half * rand(0.36, 0.54);
      const ry = half + sway;
      const row = test ? rand(0.158, 0.227) : rand(0.14, 0.86);
      const span = fast ? rand(1.95, 2.26) : rand(2.48, 2.84);
      const cross = 1 / (1 / rand(2.57, 3.03) + 1.35 * storm.gale / viewW);
      return {
        test, narrow, age: 0, span, cross, duration: cross + span + 0.51,
        x: measuredX + viewW / 2, y: measuredY + row * viewH,
        rx: viewW / 2, ry, half, sway,
        long: rand(0.91, 1.56) * TAU, short: rand(2.21, 3.65) * TAU,
        phase: rand(0, TAU), ripple: rand(0, TAU),
        breeze: rand(208, 253) * size + speed * 0.08,
        lift: half * rand(1.03, 1.26),
        crest: rand(0.46, 0.57), halfTurn: (fast ? rand(0.63, 0.79) : rand(0.80, 1.04)) * Math.sqrt(size),
        lead: Math.random() < 0.44 ? -1 : 1,
        fold: rand(0.25, 0.76), spread: rand(0.58, 0.82),
        skew: rand(-0.205, 0.205), backWidth: rand(0.66, 0.75),
        rate: rand(2.84, 4.12), swell: rand(0.72, 1.23)
      };
    }

    function moveCurrent(g, dt, gain) {
      g.age += dt;
      g.gain = gain * smoothstep(0, 0.58, g.age) * smoothstep(0, 0.57, g.duration - g.age);
      return g.age < g.duration;
    }

    // Finite support makes the wind fade to zero at both edges.
    function pulse(t) {
      if (t <= -1 || t >= 1) return 0;
      const a = 1 - t * t;
      return a * a;
    }

    function streamHeight(g, along) {
      return g.y + g.sway * (
        0.65 * Math.sin(g.phase + g.long * along - g.age * 0.52) +
        0.35 * Math.sin(g.ripple + g.short * along + g.age * 1.26)
      );
    }

    // The drift extends a little ahead of and behind the sharper bend.
    function envelope(g, along, lag) {
      const time = g.age - lag - (0.105 + 0.79 * along) * g.cross;
      return pulse((time / g.span - 0.5) / 0.71);
    }

    // Follow air through the shallow layer. A moving crest bends some of
    // the stream back over itself, then leaves it moving downstream.
    function rideCurrent(f, dt, loose, g) {
      let u = 0, v = 0, bend = 0;
      const inertia = f.inertia || 1;
      if (g && Math.abs(f.y - g.y - (f.current === g ? f.bendY : 0)) < g.ry) {
        const along = (f.x - g.x) / (2 * g.rx) + 0.5;
        if (f.current !== g) {
          f.current = g;
          const variation = Math.cos(f.phase * 5 - g.phase);
          f.delay = 0.24 + 0.22 * variation;
          f.shear = 0.077 * Math.sin(f.phase * 3 + g.ripple);
          const drag = smoothstep(0.78 + 0.21 * g.narrow, 1.64, inertia);
          f.coupling = f.soft ? 0.15 : loose ? 0.41 : 0.21 + 0.89 * (1 - drag);
          // Sample arrival in the moving air. Changing direction cannot
          // send the same grain back through the crest a second time.
          f.arrival = f.delay + g.cross * along + (g.crest + f.shear) * g.span;
          f.turnTime = g.halfTurn * (1 + 0.075 * g.narrow + 0.17 * Math.sin(f.phase + g.ripple));
          const curl = 0.5 + 0.5 * Math.cos(f.phase * 7 - g.phase);
          f.turn = smoothstep(0.10 - 0.18 * g.narrow, 0.76 - 0.25 * g.narrow, curl)
            * smoothstep(0, 0.32 * f.turnTime, f.arrival - g.age);
          f.bendY = f.bendSpeed = f.run = 0;
        }
        // Wind follows the bend. The lift itself must not eject a flake
        // from the stream halfway through the turn.
        const offset = (f.y - f.bendY - streamHeight(g, along)) / g.half;
        const depth = (offset + 0.20 * Math.sin(g.ripple + f.phase * 9)) / 0.80;
        if (Math.abs(depth) < 1 && along > -0.06 && along < 1.06) {
          const weight = g.gain * f.coupling * pulse(depth * depth);
          const age = g.age - f.arrival;
          const forward = 0.60 * envelope(g, along, f.delay)
            + 0.40 * pulse((age + g.span * 0.45 * f.shear) / (g.span * 0.71));
          const a = 0.65 * Math.cos(g.phase + g.long * along - g.age * 0.52);
          const b = 0.35 * Math.cos(g.ripple + g.short * along + g.age * 1.26);
          const slope = g.sway * (g.long * a + g.short * b) / (2 * g.rx);
          const sway = g.sway * (1.26 * b - 0.52 * a);
          const z = age / f.turnTime;
          const edge = 0.30 - 0.13 * g.narrow;
          const lip = 1 - edge * (1 - pulse((along - g.fold) / g.spread));
          // Let the passing air carry a grain forward before it can turn.
          if (age < 0) f.run += Math.max(0, f.push || 0) * dt;
          const curl = f.turn * lip * smoothstep(1, (33 - 9 * g.narrow) * storm.size / (1 + storm.gale / 340), f.run);
          const roll = smoothstep(0.13, 0.90 - 0.21 * g.narrow, curl * weight);
          const fold = 0.50 * curl * weight + 0.50 * roll;
          const push = g.breeze * forward;
          const back = push + (1.14 + 0.06 * g.narrow) * storm.gale
            + (190 + 0.29 * storm.gale) * storm.size;
          const lift = Math.min(152, f.speed * (1 + (f.fall || 0)));
          // The derivative of the arch gives a paired lift and release.
          // Its return stroke lies between them and has a shorter reach.
          const q = z + g.skew * (1 - z * z);
          const arch = Math.abs(z) < 1 ? 4 * q * (1 - q * q) * (1 - 2 * z * g.skew) : 0;
          bend = g.lead * (0.48 * weight + 0.58 * fold) * g.lift * arch / f.turnTime;
          const reverse = pulse((z + 0.86 * f.shear + 0.76 * g.skew) / g.backWidth);
          // A shallower undulation carries through the approach and exit.
          const ripple = Math.sin(g.rate * age + g.phase + 4 * f.shear);
          bend += weight * forward * (1 - 0.82 * reverse) * g.swell * g.half * ripple;
          u = weight * push - fold * back * reverse;
          const carry = Math.max(0.78 * forward * weight, fold * pulse(z / 1.54));
          v = weight * forward * ((g.breeze + storm.gale) * slope + sway) - lift * carry;
        }
      }
      if (!u && !v && !bend && !f.push && !f.lift) return;
      const ease = dt / (dt + (u || v || bend ? 0.11 : 0.172) * inertia);
      f.push = (f.push || 0) * (1 - ease) + u * ease;
      f.lift = (f.lift || 0) * (1 - ease) + (v + bend) * ease;
      if (g && f.current === g) {
        f.bendSpeed += (bend - f.bendSpeed) * ease;
        f.bendY += f.bendSpeed * dt;
      }
      if (!u && !v && !bend && f.push * f.push + f.lift * f.lift < 0.01) f.push = f.lift = 0;
    }

    function endFront() {
      if (!storm.front) return;
      storm.front = null;
      if (onGust) onGust(null);
    }

    function advanceFront(strength, dt) {
      const gain = smoothstep(0.04, 0.21, strength) * (1 - smoothstep(0.4, 0.65, strength));
      const test = storm.testPending;
      if (test || (!storm.front && gain && !storm.current)) {
        if (!test) {
          if (!storm.quiet) storm.quiet = rand(48, 102);
          storm.quiet -= dt;
          if (storm.quiet > 0) return;
          storm.quiet = rand(48, 102);
        }
        storm.testPending = false;
        storm.current = null;
        const g = storm.front = makeCurrent(false, test);
        if (onGust) onGust({ test, x: g.x, y: g.y, rx: g.rx, ry: g.ry, duration: g.duration });
      }
      const g = storm.front;
      if (g && ((!g.test && !gain) || !moveCurrent(g, dt, g.test ? 1 : gain))) endFront();
    }

    function gustAt(x, y) {
      const g = storm.front || storm.current;
      if (!g || Math.abs(y - g.y) >= g.ry) return 0;
      const along = (x - g.x) / (2 * g.rx) + 0.5;
      if (along < 0 || along > 1) return 0;
      const offset = (y - streamHeight(g, along)) / g.half;
      return g.gain * g.breeze * pulse(offset) * envelope(g, along, 0);
    }

    // Skim the exposed edge of a bank as a gust reaches it, then let
    // stronger wind lift successive patches. Keep the packed layer anchored.
    function skim(dt) {
      if (!target || powder.length >= 1800) return;
      const spacing = 870 * storm.size;
      const current = storm.front || storm.current;
      for (const bank of visible) {
        const aim = bank === ground && current ? current.x : bank.x + bank.width * 0.5;
        const gust = gustAt(aim, bank === ground ? bank.y - bank.depth * 0.6 : bank.y);
        const arrival = gust > 17 && bank.lastFront !== current;
        const distance = storm.travel - bank.x + bank.y * 0.20 + 39 * bank.seed;
        const pass = Math.floor(distance / spacing);
        if (!arrival && (storm.gale < 64 ||
            pass === Math.floor((distance - storm.gale * dt) / spacing))) continue;
        if (arrival) bank.lastFront = current;
        const force = smoothstep(36, 740, storm.gale + gust);
        const load = Math.min(1, 0.11 + 0.89 * force + 0.4 * Math.min(1, gust / 105));
        const center = bank === ground && arrival ? aim : rand(0.13, 0.85) * bank.width;
        const span = Math.min(14 + 17 * load, bank.width / 3);
        const start = Math.max(0, Math.floor((center - span) / bank.step));
        const end = Math.min(bank.snow.length, Math.ceil((center + span) / bank.step));
        const floor = bank === ground
          ? ground.limit(capacity) * (1 - 0.22 * load)
          : capacity * (1 - 0.18 * load);
        for (let i = start; i < end; i++) {
          const loose = bank.snow[i] - floor * bank.cap[i];
          if (loose <= 0) continue;
          const shape = 1 - smoothstep(0, span, Math.abs((i + 0.5) * bank.step - center));
          const fraction = Math.min(loose / bank.snow[i], 0.16 * load * shape);
          if (fraction > 0) lift(bank, i, fraction, 240 + 350 * load, 0, true);
        }
      }
    }

    // Stronger currents travel with the wind, one crossing at a time.
    function advanceCurrent(strength, dt) {
      const gain = smoothstep(0.32, 0.50, strength) * (1 - smoothstep(0.67, 0.77, strength));
      if (!gain || storm.front) {
        storm.current = null;
        return;
      }
      if (!storm.current) {
        if (!storm.rest) storm.rest = rand(0.52, 1.24);
        storm.rest -= dt;
        if (storm.rest > 0) return;
        storm.rest = rand(9, 19);
        storm.current = makeCurrent(true, false);
      }
      if (!moveCurrent(storm.current, dt, gain)) storm.current = null;
    }

    function airConditions(strength) {
      storm.strength = strength;
      const build = smoothstep(0.16, 0.88, strength);
      // Ease into the gale at 58% Whirl. By 80% it has about the
      // speed previously reached at 90%. Keep the maximum unchanged.
      const t = clamp((strength - 0.35) / 0.65, 0, 1);
      // Meet the linear high-speed section at the same value and slope.
      const drive = t < 0.5 ? t * t * (3.2 - 2.8 * t) : 1.1 * t - 0.1;
      const fast = drive * (1.5 - 0.5 * drive);
      const size = clamp(Math.sqrt(Math.min(viewW / 1100, viewH / 660)), 0.68, 1.12);
      storm.size = size;
      storm.fast = fast;
      storm.gale = strength * (163 + build * (117 + 190 * (size - 1))) + 525 * drive * size;
      storm.fall = build * (0.61 + 0.82 * strength) + 2.4 * fast;
      storm.turbulence = build * size * (0.52 - 0.44 * fast);
      // More flakes cross each ledge in a storm, but most blow past.
      // Those that settle leave a smaller amount of snow behind.
      storm.catchRate = 0.60 / (1 + 0.46 * build + 1.50 * fast);
      storm.retention = 1 / (1 + 0.60 * build + 1.94 * fast);
    }

    function advanceStorm(strength, dt) {
      airConditions(strength);
      storm.travel += dt * storm.gale;
      advanceFront(strength, dt);
      advanceCurrent(strength, dt);
      skim(dt);
    }

    function blow(f, dt, loose, vx, vy) {
      // The wind sets the direction. Each flake varies slightly in speed
      // and pitch without locking the surrounding snow into waves.
      const fast = loose ? storm.fast : f.fast;
      const gale = loose ? storm.gale : f.gale;
      const fall = loose ? storm.fall : f.fall;
      const drag = f.soft ? 0.82 + 0.18 * f.match + 0.069 * fast : 1;
      const layer = drag * (0.47 + f.speed * 0.0125);
      const a = Math.sin(elapsed * (0.68 + f.speed * 0.012) + f.phase);
      const b = Math.cos(elapsed * 1.13 + f.phase * 3);
      const rough = layer * storm.turbulence;
      const current = storm.front || storm.current;
      if (current || f.push || f.lift) rideCurrent(f, dt, loose, current);
      let u = layer * gale + rough * (30 * a - 15 * b);
      const descent = f.speed * speedFactor;
      let v = descent * fall + rough * (39 * b + 22 * a);
      // Fast snow rides shallow, staggered undulations. Rotate the
      // velocity so the flake keeps its speed through each bend.
      if (fast && !loose) {
        const flutter = Math.sin(elapsed * (5.1 + 0.034 * f.speed) + f.phase);
        const swell = Math.sin(elapsed * 3.25 + 5 * f.phase);
        const tilt = fast * (0.116 * flutter + 0.051 * swell);
        const cos = Math.cos(tilt), sin = Math.sin(tilt);
        const along = u, down = v + descent;
        u = along * cos - down * sin;
        v = along * sin + down * cos - descent;
      }
      u += f.push || 0;
      v += f.lift || 0;

      // A stroke adds a small impulse to the local wind. Loose powder
      // keeps the kick from the brush as the air gradually picks it up.
      const mix = loose ? (f.fine ? smoothstep(0, 0.35, f.age) : smoothstep(0.16, 0.95, f.age)) : 1;
      vx += mix * u;
      vy += mix * v;
      const speed2 = vx * vx + vy * vy;
      const terminal = 620 + 570 * fast;
      if (speed2 > terminal * terminal) {
        const speed = Math.sqrt(speed2);
        const excess = speed - terminal;
        const limit = (terminal + excess / (1 + excess / 175)) / speed;
        vx *= limit;
        vy *= limit;
      }
      f.x += vx * dt;
      f.y += vy * dt;
      f.airX = vx;
      f.airY = vy;
    }

    function step(dt) {
      elapsed += dt;
      for (const bank of banks.values()) if (bank.settling) bank.settle(dt, light);
      if (ground?.settling) ground.settle(dt, light);
      if (ground?.slumping) ground.easeEdges(dt);
      // Adjust descent in flight. Wind, brush impulses and the flake budget
      // keep their own scales, even when the speed control is dragged fast.
      const wantedSpeed = speed / CALM_REFERENCE;
      speedFactor += (wantedSpeed - speedFactor) * (1 - Math.exp(-10 * dt));
      if (Math.abs(wantedSpeed - speedFactor) < 0.00001) speedFactor = wantedSpeed;
      const priorWhirl = currentWhirl;
      currentWhirl += (whirl - currentWhirl) * (1 - Math.exp(-4.2 * dt));
      if (Math.abs(currentWhirl - whirl) < 0.0001) currentWhirl = whirl;
      const strength = Math.max(0, (currentWhirl - WIND_START) / (1 - WIND_START));
      const swirl = strength ? WIND_START * (0.8 + 0.4 * WIND_START) * (1 - smoothstep(0, 0.34, strength))
        : currentWhirl * (0.8 + 0.4 * currentWhirl);
      if (currentWhirl !== priorWhirl) population();
      if (strength || storm.strength || storm.front || storm.testPending) advanceStorm(strength, dt);
      wind *= Math.exp(-1.75 * dt);
      // Fade the calm drift as the wind takes over.
      const breeze = (Math.cos(elapsed * 0.31) * 9 + Math.sin(elapsed * 0.89) * 4)
        * (1 - smoothstep(0, 0.23, strength));
      const flutter = 8.5 - 7 * storm.fast;
      const transfer = 1 - Math.exp(-3.7 * dt);
      const dragX = 1 - Math.exp(-1.12 * dt);
      const dragY = 1 - Math.exp(-3.05 * dt);
      feedEdges(dt);

      for (const particles of [flakes, powder]) {
        const loose = particles === powder;
        for (let i = particles.length - 1; i >= 0; i--) {
          const f = particles[i];
          if (loose) {
            f.age += dt;
            if (f.fine && f.age > 1) f.r *= Math.exp(-2.2 * dt);
          } else if (f.gale !== storm.gale || f.match !== windMatch) {
            coast(f, dt);
          }
          const prevX = f.x, prevY = f.y;
          const flow = breeze + flutter * Math.sin(elapsed * 1.16 + f.phase);
          // A lifted cloud carries the sweep's momentum for about a second.
          const damping = loose && f.age < 1.28 ? 0.08 * dt : dragX;
          f.vx += (flow - f.vx) * damping + f.carryX * transfer;
          f.vy += (f.speed * speedFactor - f.vy) * dragY + f.carryY * transfer;
          f.carryX *= 1 - transfer;
          f.carryY *= 1 - transfer;
          const arc = swirl && (!loose || f.age > 1.28)
            ? swirl * whirlVelocity(f, elapsed - dt / 2) * (loose ? smoothstep(1.28, 2, f.age) : 1)
            : 0;
          const vx = f.vx + wind * (0.65 + f.speed / 110) + arc;
          if (strength || storm.front || f.gale || f.push || f.lift) blow(f, dt, loose, vx, f.vy);
          else {
            f.x += vx * dt;
            f.y += f.vy * dt;
            f.airX = vx;
            f.airY = f.vy;
          }
          const dx = f.x - prevX;
          const crossed = f.x < -10 || f.x > width + 10;
          const done = land(f, prevY, dx) || f.y > (loose ? docHeight : band + height) + f.r
            || (loose && f.age > (f.fine ? 2 : 19));
          if ((done || crossed) && !loose && f.slot >= target) {
            occupied[f.slot] = 0;
            nextSlot = Math.min(nextSlot, f.slot);
            particles[i] = particles[particles.length - 1];
            particles.pop();
          } else if (done) {
            if (loose) {
              particles[i] = particles[particles.length - 1];
              particles.pop();
            } else {
              spawn(f, false);
            }
          } else if (crossed) {
            const toRight = f.x < -10;
            f.x += toRight ? width + 20 : -width - 20;
            // Recycling at a document edge enters a different patch of
            // air. Keep the prevailing wind but leave the local turn behind.
            const current = storm.front || storm.current;
            if (current && f.current === current) {
              f.arrival += toRight ? current.cross : -current.cross;
              if (current.age > f.arrival - f.turnTime) f.turn = 0;
              f.run = f.bendY = f.bendSpeed = f.push = f.lift = 0;
            }
          }
        }
      }
    }

    // A pile responds to physical contact, even if one event crosses the
    // whole row. It does not depend on the speed or direction of the wind.
    function brushPiles(x, y, dx, dy, dt, radius, distance2) {
      const vx = dx / dt, vy = dy / dt;
      const left = Math.min(x, x - dx) - radius;
      const right = Math.max(x, x - dx) + radius;
      for (const bank of visible) {
        if (bank === ground) {
          if (bank.y > Math.max(y, y - dy) + radius + bank.pad) continue;
          // The lower edge of the swept brush scoops a groove. A pass at
          // the crest takes a little snow. A pass at the floor digs deep.
          const r = radius * 1.23;
          const from = Math.max(0, Math.floor((left - r) / bank.step));
          const to = Math.min(bank.snow.length - 1, Math.ceil((right + r) / bank.step));
          const lead = dx ? Math.sign(dx) * r * dy / Math.hypot(dx, dy) : 0;
          for (let i = from; i <= to; i++) {
            const h = bank.snow[i];
            if (h < 0.001) continue;
            const px = (i + 0.5) * bank.step;
            const t = dx ? clamp((px + lead - x + dx) / dx, 0, 1) : Number(dy >= 0);
            const d = Math.abs(px - x + dx * (1 - t));
            if (d >= r) continue;
            const cut = y - dy * (1 - t) + Math.sqrt(r * r - d * d) - (bank.y - h);
            const taper = smoothstep(0, r * 0.76, r - Math.max(0, Math.abs(px - (x - dx / 2)) - Math.abs(dx) / 2));
            if (cut > 0) lift(bank, i, Math.min(1, cut / h) * taper, vx, vy);
          }
          continue;
        }
        if (bank.x > right || bank.x + bank.width < left ||
            bank.y < Math.min(y, y - dy) - radius - 8 ||
            bank.y > Math.max(y, y - dy) + radius + maxDepth) continue;
        const a = Math.max(0, Math.floor((left - bank.x) / bank.step));
        const b = Math.min(bank.snow.length - 1, Math.ceil((right - bank.x) / bank.step));
        for (let i = a; i <= b; i++) {
          if (bank.snow[i] + bank.pending[i] < 0.001) continue;
          const px = bank.x + (i + 0.5) * bank.step;
          const py = bank.y + bank.base[i] - bank.snow[i] * 0.5;
          const d = Math.sqrt(distance2(px, py));
          if (d < radius) lift(bank, i, Math.min(1, (radius - d) / 3), vx, vy);
        }
      }
    }

    function brush(e) {
      if (paused || document.hidden) return;
      if (moved || measuredX !== window.scrollX || measuredY !== window.scrollY) measure();
      const fingerStroke = e.pointerType === 'touch';
      const x = e.clientX + window.scrollX, y = e.clientY + window.scrollY, t = e.timeStamp;
      const trail = pointers.get(e.pointerId);
      const prev = trail && trail[trail.length - 1];
      const connected = prev && e.type !== 'pointerdown' && t >= prev.t;
      const dx = connected ? x - prev.x : 0;
      const dy = connected ? y - prev.y : 0;
      const length2 = dx * dx + dy * dy;
      if (connected && !length2) return;
      const gap = connected ? t - prev.t : 0;
      function distance2(px, py) {
        const rx = x - px, ry = y - py;
        const u = clamp((rx * dx + ry * dy) / (length2 || 1), 0, 1);
        return (rx - dx * u) ** 2 + (ry - dy * u) ** 2;
      }

      // An idle mouse can cross a pile on its first move. Retain the last
      // contact point across the pause, but start a new airflow history.
      brushPiles(x, y, dx, dy, clamp(gap, 4, 50) / 1000,
        fingerStroke ? 30 : 13, distance2);
      if (!connected || gap > 90) {
        const first = { x, y, t, path: 0, skipUntil: 0 };
        // A brief pause at the end of a broad sweep can separate the two
        // strokes. Remember the turn without applying force across the gap.
        if (connected && gap < 650 && prev.skipUntil < prev.t) {
          const along = dx * (prev.x - trail[0].x) + dy * (prev.y - trail[0].y);
          if (along < -90 * Math.sqrt(length2)) first.turnUntil = t + 560;
        }
        pointers.set(e.pointerId, [first]);
        return;
      }

      const distance = Math.sqrt(length2);
      const path = prev.path + distance;
      const sample = { x, y, t, path, skipUntil: prev.skipUntil };
      trail.push(sample);
      while (trail.length > 256 || (trail.length > 2 && trail[1].t <= t - 170)) trail.shift();

      // Average speed over a few samples so a single unevenly delivered
      // event cannot turn a steady stroke into a flick.
      let n = trail.length - 2;
      while (n > 0 && t - trail[n].t < 42) n--;
      const recent = trail[n], start = trail[0];
      const seconds = Math.max(0.001, (t - recent.t) / 1000);
      const speed = (path - recent.path) / seconds;
      const pathSpeed = (path - start.path) * 1000 / Math.max(1, t - start.t);
      const gate = Math.min(speed, pathSpeed * 0.8 + speed * 0.2);
      if (gate >= FLICK_SPEED || distance > Math.max(58, gap * 3.6)) {
        sample.skipUntil = t + 35;
        return;
      }
      if (t < sample.skipUntil) return;
      const transfer = Math.min(0.82, 245 / (speed + 155)) / seconds;
      const airX = (x - recent.x) * transfer;
      const airY = (y - recent.y) * transfer;
      // A deliberate return sweep can turn the moving flakes. Require a
      // long outbound stroke so shaking in place never triggers this.
      const ux = recent.x - start.x, uy = recent.y - start.y;
      if (ux * airX + uy * airY < -22000) sample.turnUntil = t + 560;
      else sample.turnUntil = prev.turnUntil || 0;
      const turning = t < sample.turnUntil;
      const progress = Math.hypot(x - start.x, y - start.y);
      const straight = smoothstep(0.44, 0.84, progress / (path - start.path));
      // Sample at the midpoint so different pointer rates give a similar impulse.
      const gain = straight * smoothstep(3, 15, progress) * smoothstep(24, 70, t - start.t - gap / 2)
        * (1 - smoothstep(FADE_SPEED, FLICK_SPEED, gate));
      if (gain < 0.002) return;

      // Keep the response close to a real stroke. Most of the impulse
      // transfers over the next few frames instead of a single event.
      const brisk = turning ? 0 : smoothstep(545, 1550, speed);
      const coupling = distance * gain * (fingerStroke ? 1.28 : 1) / (33 + 14 * brisk);
      const immediate = (fingerStroke ? 0.34 : 0.21) - 0.17 * brisk;
      const spread = (65 - 21 * brisk) * (fingerStroke ? 1.16 : 1);
      const range = reach * (fingerStroke ? 1.12 : 1);
      const midX = x - dx / 2, midY = y - dy / 2;
      for (const list of [flakes, powder]) {
        for (const f of list) {
          const d2 = (f.x - midX) ** 2 + (f.y - midY) ** 2;
          if (d2 >= range * range) continue;
          if (list === powder && f.age < 1.28) {
            if (d2 >= 86 ** 2) continue;
            const falloff = gain * (1 - Math.sqrt(d2) / 86) ** 2;
            f.vx = clamp(f.vx + clamp(dx, -35, 35) * falloff * 0.43, -170, 170);
            f.vy = clamp(f.vy + clamp(dy, -35, 35) * falloff * 0.32, -210, 170);
            continue;
          }
          const falloff = (1 - d2 / (range * range)) / (1 + d2 / (spread * spread)) ** 2;
          // Flakes already moving the other way take time to turn around.
          const descent = f.speed * speedFactor;
          const opposing = turning ? 0 : Math.max(0, -airX * f.vx - airY * (f.vy - descent));
          const k = 1 - Math.exp(-coupling * falloff / (1 + opposing / 11000));
          // The out-of-focus layer picks up only a fraction of a hand sweep.
          const response = f.soft ? 0.26 - 0.09 * storm.strength : (fingerStroke ? 1.22 : 1);
          const ax = (airX * response - f.vx - f.carryX) * k;
          const ay = (descent + (airY - descent * 0.12) * response - f.vy - f.carryY) * k;
          // Keep the delayed part bounded when a stroke reverses.
          f.vx += ax * immediate;
          f.vy += ay * immediate;
          f.carryX += ax * (1 - immediate);
          f.carryY += ay * (1 - immediate);
        }
      }
    }

    // Touch starts as a normal tap. A sideways stroke brushes immediately.
    // On a scrollable page, waiting for the small ring before moving reserves
    // this one stroke for snow, including its vertical motion.
    let finger = null, holdTimer = 0, ring = null;
    function finishTouch() {
      clearTimeout(holdTimer);
      if (ring) ring.remove();
      ring = finger = null;
      pointers.delete('finger');
    }

    function showBrush(x, y) {
      if (!ring) {
        ring = document.createElement('span');
        ring.setAttribute('aria-hidden', 'true');
        ring.dataset.snowBrush = '';
        ring.style.cssText = 'pointer-events:none;position:absolute;box-sizing:border-box;display:block;width:60px;height:60px;border-radius:50%;border:1.5px solid #5c9ef5aa;box-shadow:0 0 0 4px #60a5fa16;background:#6fb0ff0c;left:0;top:0;';
        scene.appendChild(ring);
      }
      ring.style.transform = 'translate(' + (x + window.scrollX - 30) + 'px,' + (y + window.scrollY - 30) + 'px)';
    }

    function startTouch(e) {
      finishTouch();
      if (paused || !touch || e.touches.length !== 1 || e.defaultPrevented) return;
      if (e.target.closest?.('input, textarea, select, [contenteditable], [data-snow-ignore]')) return;
      const p = e.touches[0];
      let panY = docHeight > viewH + 1, panX = width > viewW + 1;
      // A pane inside a one-screen page may itself scroll. Honor native
      // panning there as well, including horizontal lists and carousels.
      for (let node = e.target; node && node !== document.body; node = node.parentElement) {
        if (node.nodeType !== 1) continue;
        if (!panY && node.scrollHeight > node.clientHeight + 1)
          panY = /auto|scroll|overlay/.test(getComputedStyle(node).overflowY);
        if (!panX && node.scrollWidth > node.clientWidth + 1)
          panX = /auto|scroll|overlay/.test(getComputedStyle(node).overflowX);
        if (panX && panY) break;
      }
      finger = { x: p.clientX, y: p.clientY, t: e.timeStamp, brushing: false, panX, panY };
      if (!e.target.closest?.('button, a[href], [role="button"]')) {
        holdTimer = setTimeout(() => {
          if (!finger || finger.brushing || paused) return;
          finger.brushing = true;
          showBrush(finger.x, finger.y);
        }, 230);
      }
    }

    function moveTouch(e) {
      if (!finger || paused) return;
      if (e.touches.length !== 1) return finishTouch();
      const p = e.touches[0], x = p.clientX, y = p.clientY;
      if (!finger.brushing) {
        const dx = Math.abs(x - finger.x), dy = Math.abs(y - finger.y);
        if (dx + dy < 4) return;
        // Leave the whole gesture to native scrolling once a pan begins.
        if (dy > dx ? finger.panY : finger.panX) return finishTouch();
        clearTimeout(holdTimer);
        finger.brushing = true;
      }
      // Some engines deliver non-cancelable movement on a surface with
      // nowhere to scroll. Those samples can still move the snow.
      if (e.cancelable) e.preventDefault();
      else if (finger.panX || finger.panY) return finishTouch();
      if (ring) showBrush(x, y);
      if (!pointers.has('finger')) {
        // A held finger starts a fresh stroke, not a very slow movement.
        const t = Math.max(finger.t, e.timeStamp - 20);
        brush({ pointerType: 'touch', type: 'pointerdown', pointerId: 'finger',
          clientX: finger.x, clientY: finger.y, timeStamp: t });
      }
      brush({ pointerType: 'touch', type: 'pointermove', pointerId: 'finger',
        clientX: x, clientY: y, timeStamp: e.timeStamp });
    }

    function pointer(e) {
      if (e.pointerType === 'touch' && ('ontouchstart' in window || !touch)) return;
      if (e.target?.closest?.('[data-snow-ignore]')) {
        pointers.delete(e.pointerId);
        return;
      }
      brush(e);
    }

    function drawnRadius(f) {
      return f.r - 0.06 * (f.fast || 0) * Math.max(0, f.r - 0.4);
    }

    // Use velocity to avoid drawing across the page on a wrap or scroll.
    // Each flake keeps its own short trail length as it passes through.
    function drawTrails(minY, maxY) {
      if (c) {
        c.globalAlpha = 0.20;
        c.beginPath();
      }
      for (const list of [flakes, powder]) {
        for (const f of list) {
          if (f.soft || f.y < minY || f.y > maxY) continue;
          const vx = f.airX, vy = f.airY;
          const speed2 = vx * vx + vy * vy;
          if (!(speed2 > 8100)) continue;
          const speed = Math.sqrt(speed2);
          const r = drawnRadius(f);
          const fast = f.fast ?? storm.fast;
          const shutter = (0.011 - 0.003 * fast) * smoothstep(104, 224, speed);
          const exposure = 1 - 0.56 * fast * (f.phase / TAU);
          const length = Math.min(5.5 + 0.6 * fast, (speed - 70) * shutter) * exposure;
          if (length < r * 0.6) continue;
          const nx = vx / speed, ny = vy / speed;
          if (batch) {
            batch.add((f.x - left) * dpr, (f.y - top) * dpr, (length + r) * dpr, r * dpr, nx, ny, 0.20, 3);
            continue;
          }
          c.moveTo(f.x - r * ny, f.y + r * nx);
          c.lineTo(f.x - nx * (length + r), f.y - ny * (length + r));
          c.lineTo(f.x + r * ny, f.y - r * nx);
        }
      }
      if (c) c.fill();
    }

    function pileChip(c, x, y, a, b, angle, taper) {
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const u = a * cos, v = a * sin, m = -b * sin, n = b * cos;
      const tip = 1 - taper, heel = 1 + taper;
      c.moveTo(x + u, y + v);
      c.quadraticCurveTo(x + u + m * tip, y + v + n * tip, x + m, y + n);
      c.quadraticCurveTo(x - u + m * heel, y - v + n * heel, x - u, y - v);
      c.quadraticCurveTo(x - u - m * heel, y - v - n * heel, x - m, y - n);
      c.quadraticCurveTo(x + u - m * tip, y + v - n * tip, x + u, y + v);
      c.closePath();
    }

    function drawPowder(minY, maxY, c) {
      // Paint a dim outer flake first. Its brighter core shrinks away
      // continuously, even when many crumbs leave a pile together.
      for (let layer = 0; layer < 2; layer++) {
        c.beginPath();
        for (const f of powder) {
          if (f.y < minY || f.y > maxY) continue;
          if (layer && (f.fine || f.age >= 1.85)) continue;
          const turn = f.phase + f.age * (2.1 + 1.35 * Math.sin(5 * f.phase));
          const fullness = f.fine ? 0.16 : 1 - smoothstep(0.48, 1.85, f.age);
          const size = f.r * (1 + 0.67 * fullness) + (f.fine ? 0 : 1.14 * fullness);
          const radius = layer ? size * fullness : size;
          const flat = 0.57 + 0.37 * fullness + 0.052 * Math.sin(2 * turn);
          // Stretch along one axis and contract the other to preserve
          // the clump area as the tapered chips tumble.
          const stretch = 1 + fullness * (0.18 + 0.065 * Math.sin(3 * f.phase));
          pileChip(c, f.x, f.y, radius * (1.24 - 0.21 * fullness) * stretch,
            radius * flat / stretch, turn, 0.26 + 0.07 * Math.sin(5 * f.phase));
        }
        c.fillStyle = color;
        c.globalAlpha = layer ? 0.86 : 0.57;
        c.fill();
        if (layer) {
          c.fillStyle = '#f6faff';
          c.globalAlpha = 0.59;
          c.fill();
        }
      }
    }

    // Powder is one filled path per layer: overlapping chips must not
    // darken each other. Keep the original curves and paint them only in
    // the strip they occupy, with the same pixel grid as the air canvas.
    let spray = null, stripY = 0;
    function dropSpray() {
      if (!spray) return;
      spray.canvas.remove();
      spray.canvas.width = spray.canvas.height = 0;
      spray = null;
    }

    function paintSpray(minY, maxY) {
      let lo = Infinity, hi = -Infinity;
      for (const f of powder) {
        if (f.y < minY || f.y > maxY) continue;
        lo = Math.min(lo, f.y);
        hi = Math.max(hi, f.y);
      }
      if (hi < lo) return dropSpray();
      const start = Math.max(0, Math.floor((lo - top - 8) * dpr));
      const end = Math.min(canvas.height, Math.ceil((hi - top + 8) * dpr));
      if (end <= start) return dropSpray();
      if (!spray) {
        const tile = document.createElement('canvas');
        tile.setAttribute('aria-hidden', 'true');
        tile.style.cssText = canvas.style.cssText;
        canvas.after(tile);
        spray = tile.getContext('2d');
        stripY = -Infinity;
      }
      const tile = spray.canvas;
      // Leave space for the next few frames of the same brush stroke.
      if (start < stripY || end > stripY + tile.height || tile.height > canvas.height ||
          tile.height > end - start + 512 || tile.width !== canvas.width) {
        // Find an edge close to both a CSS pixel and a whole bitmap pixel.
        // This avoids a subpixel jump when the compositor rounds the strip.
        const edge = (at, direction) => {
          let y = clamp(at + direction * 96, 0, canvas.height);
          for (let i = 0; i < 32; i++) {
            const css = y * areaH / canvas.height;
            if (Math.abs(css - Math.round(css)) < 0.02) break;
            y += direction;
          }
          return y;
        };
        stripY = edge(start, -1);
        const h = edge(end, 1) - stripY;
        if (tile.width !== canvas.width) tile.width = canvas.width;
        if (tile.height !== h) tile.height = h;
      }
      const scale = areaH / canvas.height;
      tile.style.left = canvas.style.left;
      tile.style.width = canvas.style.width;
      tile.style.top = top + stripY * scale + 'px';
      tile.style.height = tile.height * scale + 'px';
      spray.resetTransform();
      spray.clearRect(0, 0, tile.width, tile.height);
      spray.setTransform(dpr, 0, 0, dpr, -left * dpr, -top * dpr - stripY);
      drawPowder(minY, maxY, spray);
    }

    function draw() {
      const nearTop = measuredY - 64, nearBottom = measuredY + viewH + 64;
      if (ground) ground.render(ground.y - ground.pad <= nearBottom, paused);
      for (const bank of banks.values()) {
        if (bank.snow && !bank.hidden) {
          bank.render(bank.y + bank.bottom >= nearTop && bank.y - bank.pad <= nearBottom, paused);
        }
      }
      const populated = flakes.length > 0 || powder.length > 0;
      if (hasAir !== populated) {
        hasAir = populated;
        sizeAir();
      }
      if (spray && (!powder.length || !batch)) dropSpray();
      if (!hasAir) return;
      if (batch) batch.clear();
      else {
        c.clearRect(left, top, areaW + 1, areaH + 1);
        c.fillStyle = color;
      }
      const minY = top - 10, maxY = top + areaH + 10;
      let trails = false;
      for (const f of flakes) {
        if (f.y < minY || f.y > maxY) continue;
        if (f.gale > 75 || Math.abs(f.push) > 90) trails = true;
        if (!f.soft) continue;
        // Foreground snow comes into focus at speed. Orient both the
        // feathered rim and the brighter ice core along actual motion.
        const r = f.r;
        const focus = smoothstep(205, 970, Math.hypot(f.airX, f.airY));
        if (!focus) {
          if (batch) {
            batch.add((f.x - left) * dpr, (f.y - top) * dpr, r * dpr, r * dpr, 1, 0, 0.044, 1);
            continue;
          }
          c.globalAlpha = 0.044;
          c.drawImage(blur, f.x - r, f.y - r, r * 2, r * 2);
          continue;
        }
        const stretch = f.phase / TAU;
        const length = r * (1 + (0.28 + 0.54 * stretch) * focus);
        const half = r * (1 - (0.49 + 0.17 * stretch) * focus);
        const angle = Math.atan2(f.airY, f.airX);
        const rim = 0.044 + 0.127 * focus;
        const core = (0.12 + 0.055 * stretch) * focus * focus;
        const a = length * (0.44 + 0.16 * stretch), b = half * 0.54;
        if (batch) {
          const x = (f.x - left) * dpr, y = (f.y - top) * dpr;
          const nx = Math.cos(angle), ny = Math.sin(angle);
          const offset = length * 0.17 * dpr;
          batch.add(x - offset * nx, y - offset * ny, length * dpr, half * dpr, nx, ny, rim, 1);
          batch.add(x, y, a * dpr, b * dpr, nx, ny, core, 2);
          continue;
        }
        c.save();
        c.translate(f.x, f.y);
        c.rotate(angle);
        c.globalAlpha = rim;
        c.drawImage(blur, -length * 1.17, -half, length * 2, half * 2);
        c.globalAlpha = core;
        c.beginPath();
        c.ellipse(0, 0, a, b, 0, 0, TAU);
        c.fill();
        c.restore();
      }
      if (trails) drawTrails(minY, maxY);
      // Larger flakes cover more pixels, so use a lighter layer for them.
      if (batch) {
        for (const f of flakes) {
          if (f.soft || f.y < minY || f.y > maxY) continue;
          const r = drawnRadius(f) * dpr;
          batch.add((f.x - left) * dpr, (f.y - top) * dpr, r, r, 1, 0, f.r > 0.97 ? 0.355 : 0.51, 0);
        }
        batch.flush();
        if (powder.length) paintSpray(minY, maxY);
        return;
      }
      for (let layer = 0; layer < 2; layer++) {
        c.globalAlpha = layer ? 0.355 : 0.51;
        c.beginPath();
        for (const f of flakes) {
          if (f.soft || f.y < minY || f.y > maxY || (f.r > 0.97) !== !!layer) continue;
          const r = drawnRadius(f);
          c.moveTo(f.x + r, f.y);
          c.arc(f.x, f.y, r, 0, TAU);
        }
        c.fill();
      }
      if (powder.length) drawPowder(minY, maxY, c);
      c.globalAlpha = 1;
    }

    function schedule() {
      if (!frame && !destroyed && !document.hidden) frame = requestAnimationFrame(tick);
    }

    function invalidate() {
      resized = true;
      schedule();
    }

    // An empty scene can sleep after the last in-flight grain has landed.
    // Keep pending deposits, wind transitions and gesture feedback alive.
    function active() {
      if (target || flakes.length || powder.length || currentWhirl !== whirl ||
          storm.front || storm.current || storm.testPending || Math.abs(wind) > 0.01 ||
          ground?.settling || ground?.slumping) return true;
      for (const bank of banks.values()) if (bank.settling) return true;
      return false;
    }

    function tick(now) {
      frame = 0;
      if (destroyed || document.hidden) return;
      if (resized || moved || now - layoutAt > 250) {
        measure();
        layoutAt = now;
      }
      if (!paused) {
        const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
        if (dt > 0) step(dt);
        if (active()) {
          last = now;
          schedule();
        } else last = 0;
      }
      draw();
    }

    function pause() {
      paused = true;
      finishTouch();
      pointers.clear();
      last = 0;
    }

    function resume() {
      paused = false;
      schedule();
    }

    function testGust() {
      if (destroyed) return;
      // Begin after measuring the current scroll position. A second
      // request replaces the first so repeated clicks cannot stack forces.
      storm.testPending = true;
      resume();
    }

    function gust(direction = 1) {
      const sign = direction < 0 ? -1 : 1;
      wind = sign * 360;
      for (const bank of visible) {
        for (let i = 0; i < bank.snow.length; i++) {
          if (bank.snow[i] + bank.pending[i] > 0) lift(bank, i, 1, sign * 580, -140);
        }
      }
      if (ground) ground.fill(0);
      schedule();
    }

    function setCover(fraction) {
      for (const bank of banks.values()) bank.fill(clamp(fraction, 0, 1) * capacity);
      if (ground) ground.fill(clamp(fraction, 0, 1) * ground.limit(capacity));
      schedule();
    }

    function setDensity(value) {
      density = clamp(value, 0, 5);
      population();
      if (!paused) schedule();
    }

    // The automatic curve stays intact during manual adjustments. The
    // master control drives the same eased weather and particle model.
    function setAmount(value) {
      if (!Number.isFinite(value)) return;
      manualAmount = clamp(value, 0, 100);
      population();
      if (!paused) schedule();
    }

    function setSpeed(percent) {
      if (Number.isFinite(percent)) speed = limitSpeed(percent);
    }

    function setIntensity(value) {
      if (!Number.isFinite(value)) return;
      whirl = clamp(value, 0, 1);
      if (!paused) schedule();
      if (manualAmount !== null) {
        manualAmount = null;
        population();
      }
    }

    function destroy() {
      destroyed = true;
      endFront();
      cancelAnimationFrame(frame);
      events.abort();
      observer.disconnect();
      finishTouch();
      for (const bank of banks.values()) release(bank);
      scene.remove();
      dropSpray();
      releaseBatch();
      canvas.width = canvas.height = 0;
      if (ground) ground.tile.width = ground.tile.height = 0;
      pointers.clear();
      banks.clear();
      visible.length = firstInRow.length = flakes.length = powder.length = 0;
    }

    function on(type, action, passive = true) {
      window.addEventListener(type, action, { capture: true, passive, signal: events.signal });
    }

    tint();
    document.body.appendChild(scene);
    observer.observe(document.body);
    observer.observe(document.documentElement);
    refresh();
    measure();
    if (amountCurve) setAmountCurve(amountCurve);
    airConditions(Math.max(0, (currentWhirl - WIND_START) / (1 - WIND_START)));
    for (let i = 0; i < target; i++) addFlake(true, false);
    draw();
    function viewportChanged() {
      pointers.clear();
      invalidate();
    }
    on('resize', viewportChanged);
    on('scroll', () => {
      pointers.clear();
      finishTouch();
      moved = true;
      schedule();
    });
    on('pointermove', pointer);
    on('pointerdown', pointer);
    if (touch) {
      on('touchstart', startTouch);
      on('touchmove', moveTouch, false);
      on('touchend', finishTouch);
      on('touchcancel', finishTouch);
    }
    on('pointerup', e => { if (e.pointerType !== 'mouse') pointers.delete(e.pointerId) });
    on('pointercancel', e => pointers.delete(e.pointerId));
    on('pointerout', e => { if (!e.relatedTarget) pointers.delete(e.pointerId) });
    on('blur', () => { pointers.clear(); finishTouch() });
    on('visibilitychange', () => {
      pointers.clear();
      last = 0;
      if (document.hidden) {
        finishTouch();
        cancelAnimationFrame(frame);
        frame = 0;
      } else invalidate();
    });

    return {
      get paused() { return paused },
      get intensity() { return whirl },
      get whirl() { return whirl },
      get amount() { return manualAmount ?? amountAt(whirl * 100) },
      get speed() { return speed },
      setIntensity, setAmount, setSpeed, setWhirl: setIntensity,
      pause, resume, gust, testGust, setCover, setDensity, setAmountCurve, amountAt, setColor, refresh, destroy
    };
  };
})();
