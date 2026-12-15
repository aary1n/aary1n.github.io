// Wireframe forms: the butterfly on the home page and the tower crane on the "you're early!" page, each a turning
// hologram of orange lines on a 2D canvas. The butterfly starts as a painted one at the tip of its left wings and
// comes apart across its body into the lines. Decoration only.
//
// The engine began as WireframeForms from ThreeUI (github.com/MengTo/threeui, MIT License, Copyright (c) 2026 Meng To;
// canonical source wireframe-forms.html, SHA-256 828c6a635b54...), "sphere" variant at speed 3. Its projection, depth
// shading, hairline strokes and square vertex marks are still what draw the lines. What is not the source's:
//   - the forms. Where the sphere nests one icosahedron inside another and ties their corners together, each wing
//     nests smaller copies of itself inside its outline and ties those corners together (which is also roughly how
//     a butterfly's veins run).
//   - the turning. The sphere tumbles about two axes; a butterfly doing that is edge-on, a few stray lines, a third
//     of the time. So these spin about the upright axis at the source's rate and are looked down on, and the
//     source's second rate only rocks that view up and down a little.
//   - the paint. Every cell of the wings can be filled from a drawing of a butterfly (static/img/wing.webp, cut by
//     tools/make_wing_texture.py) with the piece of the drawing that lies in the same place on the drawn wing, on a
//     second canvas under the lines.
//   - the hologram. The lines run from amber where they are nearest, through orange, to crimson where they are
//     furthest (--wire-near, --wire-ink and --wire-far in site.css, which also gives them their glow), are crossed
//     by scan lines, and flicker slightly.
//   - the dissolve. From the painted side to the other, the paint goes and the lines come: across a band in the
//     middle each painted cell shrinks, lifts off the wing and fades, rimmed in orange as it goes. The band drifts
//     slowly from side to side.
(() => {
  const SPEED = 3;                         // x the authored rotation
  const SIZE = 1;                          // x the authored 0.8px line
  const SPIN_Y = 0.005, SPIN_X = 0.002;    // radians a frame at 60fps, as authored
  const FOV = 400;
  const REF = 480;                         // the component's widest box; forms are drawn to fit one 480 by 384 and scale with the canvas
  const STRENGTH = 0.62;                   // how solid the lines are at their nearest (the source's white ones: 0.4)
  const DEEP = 150;                        // how far in front of and behind the middle the colour runs from near to far
  const FAINTEST = 0.3;                    // how faint the furthest lines get (the source's: 0.1), so the far colour still shows

  // the dissolve, measured across the butterfly in its own units (a wing is about 140 long)
  const BAND = 150;        // how wide the stretch is over which it goes from all paint to all lines
  const CENTRE = -12;      // where the middle of that sits: 0 is the body, negative is over on the lines' side
  const SWEEP = 34;        // how far the middle drifts either way
  const PERIOD = 17;       // seconds for it to drift over and back
  const GRAIN = 46;        // how unevenly neighbouring cells go: 0 is a clean edge
  const LIFT = 44;         // how far a cell floats off the wing by the time it's gone
  const TRACE = 0.07;      // how much of the lines still shows over the fully painted part

  // the hologram
  const SCAN = 3;          // px between scan lines; 0 for none
  const SCAN_DEPTH = 0.3;  // how much of the lines each one takes out
  const FLICKER = 0.07;    // how much the brightness wavers

  // ---------- forms: { points, edges, pose(seconds)?, tilt, sway, turn, pace?, zoom?, skin?, across?, adrift? } ----------
  // tilt: how far down on it we look, in radians; sway: how far that rocks either way; turn: the angle it starts at;
  // pace: how fast it turns, as a share of the usual 7 seconds a turn;
  // zoom: how much bigger than its coordinates to draw it; skin: triangles to fill from the picture, each
  // [three point ids, where those three corners are in the picture as x0, y0, x1, y1, x2, y2, which sheet it is part of];
  // across: for each point, how far over towards the painted side it is; adrift: the way cells float off as they go.

  function builder() {
    const points = [], edges = [];
    const point = (x = 0, y = 0, z = 0) => points.push({ x, y, z }) - 1;
    const chain = (ids, closed) => {
      for (let i = 1; i < ids.length; i++) edges.push([ids[i - 1], ids[i]]);
      if (closed) edges.push([ids[ids.length - 1], ids[0]]);
    };
    return { points, edges, point, chain };
  }

  // Standing on the turntable: x across the wings, z along the body (head towards -z), -y up out of its back.
  function butterfly() {
    const { points, edges, point, chain } = builder();
    const REST = 0.5;      // radians the wings are held up from flat
    const FLAP = 0.3;      // how far either side of that they open and close; 0 holds them still
    const BEAT = 3.8;      // seconds for one open-and-close
    const CAMBER = 7;      // how far the middle of a wing bows out of its plane
    const HINGE = 3.5;     // where the wings join the thorax, out from the midline
    const SCALLOP = 5;     // how far the margin dips in between vein tips
    const RINGS = [0.5, 0.8];  // copies of the outline nested inside it: the cell by the body, the band near the edge

    // body: head, neck, thorax, waist and abdomen as diamonds strung between two tips
    let prev = Array(4).fill(point(0, 0, -41));
    for (const [z, r] of [[-36, 3], [-30, 1.8], [-20, 5], [-2, 3.2], [18, 3.6], [38, 2.4]]) {
      const ring = [point(r, 0, z), point(0, r, z), point(-r, 0, z), point(0, -r, z)];
      chain(ring, true);
      ring.forEach((id, i) => edges.push([prev[i], id]));
      prev = ring;
    }
    const tail = point(0, 0, 56);
    prev.forEach((id) => edges.push([id, tail]));
    for (const s of [1, -1]) chain([point(s * 1.5, -1, -38), point(s * 9, -6, -57), point(s * 19, -10, -73), point(s * 24, -10, -80)]);

    // wings: the vein tips, from the front of the root round the margin to the back of it, as [out from the hinge,
    // along the body]. `outer` is the run of tips along the outside edge, which is scalloped between them.
    // `art` is where the same points fall on the drawn wing in wing.webp, in its pixels: front of the root, each tip,
    // back of the root. They sit just outside the drawn edge, so its own ragged margin is what shows.
    const FORE = { root: [-24, -8], lift: 1, lag: 0, outer: [3, 8], tips: [
      [30, -52], [62, -80], [96, -102], [124, -112], [136, -96], [137, -72], [131, -48], [118, -26], [98, -10], [64, -5], [30, -5]],
      art: [[262, 15], [191, 38], [120, 73], [63, 112], [22, 155], [0, 197], [28, 233], [95, 236], [145, 234], [195, 225], [213, 155], [240, 90], [278, 37]] };
    const HIND = { root: [-6, 14], lift: 0.85, lag: 0.45, outer: [2, 9], tips: [
      [34, -8], [70, -6], [100, 4], [114, 24], [112, 48], [100, 70], [80, 86], [56, 92], [34, 84], [16, 62], [6, 36]],
      art: [[283, 38], [258, 67], [233, 107], [210, 165], [193, 225], [212, 253], [250, 267], [298, 273], [345, 265], [392, 240], [432, 203], [408, 127], [330, 73]] };
    const PAINTED = 1;     // which side stays painted: 1 is the butterfly's own left, as in the drawing; -1 its right
    const wings = [], skin = [], across = [];
    for (const side of [1, -1]) {
      for (const shape of [FORE, HIND]) {
        const [v0, v1] = shape.root, vc = (v0 + v1) / 2;
        const rim = [[0, v0], ...shape.tips, [0, v1]];
        const local = [];
        const place = (u, v, t) => {
          const id = point();
          local.push({ id, u: u * t, v: vc + (v - vc) * t, w: CAMBER * 4 * t * (1 - t) });
          across[id] = PAINTED * side * (HINGE + u * t);   // along the wing as it lies flat, so a flap doesn't move the dissolve
          return id;
        };
        const rings = [...RINGS, 1].map((t) => rim.map(([u, v]) => place(u, v, t)));
        const edge = rings[rings.length - 1];
        rings.slice(0, -1).forEach((ring) => chain(ring, true));
        rings.forEach((ring, r) => { if (r) ring.forEach((id, i) => edges.push([rings[r - 1][i], id])); });
        // the outline, dipping in halfway between neighbouring tips along the outside edge
        for (let i = 0; i < rim.length; i++) {
          const j = (i + 1) % rim.length;
          if (i > shape.outer[0] && i <= shape.outer[1]) {
            const mu = (rim[i][0] + rim[j][0]) / 2, mv = (rim[i][1] + rim[j][1]) / 2;
            const pull = 1 - SCALLOP / Math.hypot(mu, mv - vc);
            chain([edge[i], place(mu * pull, vc + (mv - vc) * pull, 1), edge[j]]);
          } else {
            edges.push([edge[i], edge[j]]);
          }
        }
        wings.push({ side, shape, local });

        // the paint: a fan from the middle of the root out to the first ring, then each band between rings, every
        // triangle paired with the same triangle on the drawn wing. All four wings have it (the right ones get the
        // left ones' drawing, mirrored); how much of it shows where is the dissolve's business.
        {
          const first = shape.art[0], last = shape.art[shape.art.length - 1];
          const ax = (first[0] + last[0]) / 2, ay = (first[1] + last[1]) / 2;
          const at = (i, t) => [ax + (shape.art[i][0] - ax) * t, ay + (shape.art[i][1] - ay) * t];
          const scales = [...RINGS, 1];
          const middle = place(0, vc, 0), sheet = wings.length;   // each wing is one sheet
          for (let i = 0; i + 1 < rim.length; i++) {
            skin.push([[middle, rings[0][i], rings[0][i + 1]], [ax, ay, ...at(i, scales[0]), ...at(i + 1, scales[0])], sheet]);
            for (let r = 0; r + 1 < rings.length; r++) {
              const a = rings[r][i], b = rings[r][i + 1], c = rings[r + 1][i + 1], d = rings[r + 1][i];
              const ta = at(i, scales[r]), tb = at(i + 1, scales[r]), tc = at(i + 1, scales[r + 1]), td = at(i, scales[r + 1]);
              skin.push([[a, b, c], [...ta, ...tb, ...tc], sheet], [[a, c, d], [...ta, ...tc, ...td], sheet]);
            }
          }
        }
      }
    }

    const pose = (seconds) => {
      for (const { side, shape, local } of wings) {
        const a = REST + FLAP * shape.lift * Math.sin((seconds / BEAT) * Math.PI * 2 - shape.lag);
        const c = Math.cos(a), s = Math.sin(a);
        for (const p of local) {
          const q = points[p.id];
          q.x = side * (HINGE + p.u * c - p.w * s);
          q.y = -(p.u * s + p.w * c);
          q.z = p.v;
        }
      }
    };
    pose(0);
    points.forEach((p, id) => { if (across[id] === undefined) across[id] = PAINTED * p.x; });   // the body and antennae
    return { points, edges, pose, skin, across, adrift: [-PAINTED * 0.8, -0.55], tilt: 0.85, sway: 0.2, turn: 0.6, pace: 0.25 };
  }

  // A tower crane with something caught on its hook.
  function crane() {
    const { points, edges, point, chain } = builder();
    const M = 8, TOP = -66, GROUND = 82;   // the mast stands on the axis it turns about, so the jib slews round it

    // mast: four posts, a square every bay, one brace winding up each face
    let below = null, ring = null;
    for (let i = 0; i <= 6; i++) {
      const y = GROUND + ((TOP - GROUND) * i) / 6;
      ring = [point(M, y, M), point(-M, y, M), point(-M, y, -M), point(M, y, -M)];
      chain(ring, true);
      if (below) ring.forEach((id, j) => { edges.push([below[j], id]); edges.push([below[j], ring[(j + 1) % 4]]); });
      below = ring;
    }
    const apex = point(0, TOP - 36, 0);
    ring.forEach((id) => edges.push([id, apex]));
    chain([point(24, GROUND, 24), point(-24, GROUND, 24), point(-24, GROUND, -24), point(24, GROUND, -24)], true);

    // jib and counter-jib: two chords with rungs and a zigzag, tied back to the apex
    const boom = (xs) => {
      const a = xs.map((x) => point(x, TOP, 5)), b = xs.map((x) => point(x, TOP, -5));
      chain(a);
      chain(b);
      a.forEach((id, i) => { edges.push([id, b[i]]); if (i + 1 < a.length) edges.push([id, b[i + 1]]); });
      return [a, b];
    };
    const [ja, jb] = boom([8, 28, 48, 68, 88, 108, 128]);
    const [ca, cb] = boom([-8, -24, -40, -56]);
    for (const id of [ja[6], jb[6], ja[3], jb[3], ca[3], cb[3]]) edges.push([apex, id]);
    // counterweight, hung under the end of the counter-jib
    const cw = [point(-40, TOP + 16, 5), point(-56, TOP + 16, 5), point(-56, TOP + 16, -5), point(-40, TOP + 16, -5)];
    chain(cw, true);
    [ca[2], ca[3], cb[3], cb[2]].forEach((id, i) => edges.push([id, cw[i]]));

    // the cable and what hangs from it swing from the trolley
    const trolley = point(88, TOP, 0);
    edges.push([ja[4], trolley], [jb[4], trolley]);
    const hung = [];
    const hang = (dx, dy, dz) => { const id = point(); hung.push({ id, dx, dy, dz }); return id; };
    const hook = hang(0, 60, 0);
    edges.push([trolley, hook]);
    const R = 9, C = 60 + R;
    const star = [hang(0, C - R, 0), hang(R, C, 0), hang(0, C, R), hang(-R, C, 0), hang(0, C, -R), hang(0, C + R, 0)];
    chain([star[1], star[2], star[3], star[4]], true);
    for (const i of [1, 2, 3, 4]) edges.push([star[0], star[i]], [star[5], star[i]]);
    edges.push([hook, star[0]]);

    const pose = (seconds) => {
      const a = 0.06 * Math.sin(seconds * 1.1), c = Math.cos(a), s = Math.sin(a);
      const t = points[trolley];
      for (const p of hung) {
        const q = points[p.id];
        q.x = t.x + p.dx * c - p.dy * s;
        q.y = t.y + p.dx * s + p.dy * c;
        q.z = t.z + p.dz;
      }
    };
    pose(0);
    return { points, edges, pose, tilt: 0.3, sway: 0.1, turn: 0.55, zoom: 1.4 };
  }

  const FORMS = { butterfly, crane };

  // ---------- engine ----------

  class WireframeEngine {
    // `picture`: the address of the image a form's skin is cut from; without one, or until it loads, only the wire shows
    constructor(canvas, form, picture) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      if (form.skin && form.skin.length && picture) {
        // the paint goes on a canvas of its own under the lines, so the two can have different opacities
        this.under = document.createElement("canvas");
        this.under.className = "paint";
        canvas.before(this.under);
        this.paint = this.under.getContext("2d");
        // each triangle, with what turns a place on the screen back into a place in the picture worked out once
        const chance = (n) => { const v = Math.sin(n * 12.9898) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };   // -1..1, the same every visit
        this.skin = form.skin.map(([ids, [x0, y0, x1, y1, x2, y2], sheet], n) => {
          const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
          const left = Math.min(x0, x1, x2), top = Math.min(y0, y1, y2);
          return { ids, sheet, x0, y0, det, ux: x1 - x0, uy: y1 - y0, vx: x2 - x0, vy: y2 - y0,
            across: (form.across[ids[0]] + form.across[ids[1]] + form.across[ids[2]]) / 3,
            grain: chance(n + 1), shimmer: chance(n + 77) * 3.1, off: [form.adrift[0], form.adrift[1], chance(n + 300) * 0.45],
            box: [left - 1, top - 1, Math.max(x0, x1, x2) - left + 2, Math.max(y0, y1, y2) - top + 2] };
        }).filter((t) => Math.abs(t.det) > 1e-6);
        this.picture = new Image();
        this.picture.onload = () => { this.painted = true; this.draw(); };
        this.picture.src = picture;
      }
      this.points = form.points;
      this.edges = form.edges;
      this.across = form.across;
      this.pose = form.pose;
      this.zoom = form.zoom || 1;
      this.pace = form.pace || 1;
      this.tilt = form.tilt;
      this.sway = form.sway;
      this.angleX = form.tilt;
      this.angleY = form.turn;
      this.rock = 0;
      this.seconds = 0;
      this.visible = true;
      this.resize();
    }

    resize() {
      const ratio = Math.min(3, Math.max(2, window.devicePixelRatio || 1));   // the source draws at 2x
      this.width = this.canvas.offsetWidth;
      this.height = this.canvas.offsetHeight;
      this.canvas.width = Math.round(this.width * ratio);
      this.canvas.height = Math.round(this.height * ratio);
      this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (this.under) {
        this.under.width = this.canvas.width;
        this.under.height = this.canvas.height;
        this.ratio = ratio;
      }
      this.cx = this.width / 2;
      this.cy = this.height / 2;
      this.fit = Math.min(this.width / REF, this.height / (REF * 0.8));
    }

    project(p) {
      let x = p.x * Math.cos(this.angleY) - p.z * Math.sin(this.angleY);
      let z = p.z * Math.cos(this.angleY) + p.x * Math.sin(this.angleY);
      let y = p.y * Math.cos(this.angleX) - z * Math.sin(this.angleX);
      z = z * Math.cos(this.angleX) + p.y * Math.sin(this.angleX);

      let scale = (FOV / (FOV + z)) * this.fit * this.zoom;
      return { x: x * scale + this.cx, y: y * scale + this.cy, z: z };
    }

    // `frames`: how many sixtieths of a second have passed, so it turns at the authored rate on any display
    advance(frames) {
      this.angleY += SPIN_Y * SPEED * this.pace * frames;
      this.rock += SPIN_X * SPEED * this.pace * frames;
      this.angleX = this.tilt + this.sway * Math.sin(this.rock);
      this.seconds += frames / 60;
      if (this.pose) this.pose(this.seconds);
    }

    // How much of the paint is left at a place `across` the form: 1 all of it, 0 none. `grain` (-1..1) and `shimmer`
    // (a phase) are a cell's own, so the edge is ragged and twinkles; leave them out for the smooth version.
    kept(across, grain = 0, shimmer = 0) {
      const middle = CENTRE + SWEEP * Math.sin((this.seconds / PERIOD) * Math.PI * 2);
      const uneven = grain ? grain * GRAIN + 0.2 * GRAIN * Math.sin(this.seconds * 1.3 + shimmer) : 0;
      const p = Math.min(1, Math.max(0, 0.5 + (across - middle + uneven) / BAND));
      return p * p * (3 - 2 * p);
    }

    draw() {
      const ctx = this.ctx, inks = this.ink || (this.ink = inkNow(this.canvas));
      // the colour at a depth: the near ink in front, the middle one at the middle, the far one behind
      const ink = (depth) => {
        const t = Math.min(1, Math.max(0, (depth + DEEP) / (2 * DEEP))) * 2, from = inks[t < 1 ? 0 : 1], to = inks[t < 1 ? 1 : 2], f = t < 1 ? t : t - 1;
        return `${Math.round(from[0] + (to[0] - from[0]) * f)}, ${Math.round(from[1] + (to[1] - from[1]) * f)}, ${Math.round(from[2] + (to[2] - from[2]) * f)}`;
      };
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, this.width, this.height);
      ctx.lineWidth = 0.8 * SIZE;

      let projected = this.points.map((p) => this.project(p));
      const shards = this.painted ? this.fill(projected) : [];
      // until there is paint the whole form is lines; after that they thin out towards the painted side
      const lines = this.painted ? (id) => TRACE + (1 - TRACE) * (1 - this.kept(this.across[id])) : () => 1;
      const waver = 1 - FLICKER * (0.5 + 0.5 * Math.sin(this.seconds * 31) * Math.sin(this.seconds * 12.7));

      this.edges.forEach((e) => {
        let p1 = projected[e[0]];
        let p2 = projected[e[1]];
        let depth = (p1.z + p2.z) / 2;
        let alpha = Math.max(FAINTEST, 1 - depth / 200) * (lines(e[0]) + lines(e[1])) / 2;

        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.strokeStyle = `rgba(${ink(depth)}, ${Math.min(1, alpha * STRENGTH) * waver})`;
        ctx.stroke();
      });

      projected.forEach((p, id) => {
        let alpha = Math.max(0.1, 1 - p.z / 200);
        if (alpha > 0.5) {
          ctx.fillStyle = `rgba(${ink(p.z)}, ${Math.min(1, alpha) * lines(id) * waver})`;
          ctx.fillRect(p.x - 1, p.y - 1, 2, 2);
        }
      });

      // the cells coming away from the paint, outlined in the lines' ink
      for (const [a, b, c, glow] of shards) {
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineTo(c.x, c.y);
        ctx.closePath();
        ctx.strokeStyle = `rgba(${ink((a.z + b.z + c.z) / 3)}, ${glow * waver})`;
        ctx.stroke();
      }

      // scan lines: thin rows taken back out of everything just drawn, creeping down
      if (SCAN) {
        ctx.globalCompositeOperation = "destination-out";
        ctx.fillStyle = `rgba(0, 0, 0, ${SCAN_DEPTH})`;
        for (let y = (this.seconds * 9) % SCAN; y < this.height; y += SCAN) ctx.fillRect(0, y, this.width, 1);
        ctx.globalCompositeOperation = "source-over";
      }
    }
  }

  // The lines' three colours, nearest first, each as [r, g, b]: --wire-near, --wire-ink and --wire-far in site.css,
  // which differ between dark and light.
  function inkNow(el) {
    const style = getComputedStyle(el);
    const read = (name, or) => {
      const parts = style.getPropertyValue(name).split(",").map(Number);
      return parts.length === 3 && parts.every(Number.isFinite) ? parts : or;
    };
    return [read("--wire-near", [242, 158, 60]), read("--wire-ink", [226, 110, 50]), read("--wire-far", [176, 44, 44])];
  }

  // The painted cells, a sheet at a time with the furthest sheet first, so the nearer wing covers the further one
  // where they overlap. Each cell is the picture drawn through the one stretch-and-shear that carries its three
  // corners in the picture onto its three corners on the screen. A cell that is part-way gone is drawn smaller,
  // fainter and floated off the wing; those come back as [corner, corner, corner, how brightly to rim it].
  WireframeEngine.prototype.fill = function (projected) {
    const g = this.paint, r = this.ratio, shards = [];
    g.setTransform(r, 0, 0, r, 0, 0);
    g.clearRect(0, 0, this.width, this.height);
    const far = new Map();   // sheet -> [summed depth, how many]
    const cells = [];
    for (const t of this.skin) {
      const kept = this.kept(t.across, t.grain, t.shimmer);
      if (kept < 0.02) continue;
      const [a, b, c] = t.ids.map((id) => projected[id]);
      const depth = (a.z + b.z + c.z) / 3, sum = far.get(t.sheet) || [0, 0];
      far.set(t.sheet, [sum[0] + depth, sum[1] + 1]);
      cells.push({ t, a, b, c, depth, kept });
    }
    const mean = (sheet) => far.get(sheet)[0] / far.get(sheet)[1];
    cells.sort((p, q) => mean(q.t.sheet) - mean(p.t.sheet));   // stable: cells keep their order within a sheet
    for (let { t, a, b, c, depth, kept } of cells) {
      let spread = 0.7;   // whole cells are cut a little wide, so no hairline of background shows between neighbours
      if (kept < 0.999) {
        const out = LIFT * (1 - kept) * (1 - kept), small = 0.3 + 0.7 * kept;
        [a, b, c] = t.ids.map((id) => {
          const m = this.points[id];
          return this.project({ x: m.x + t.off[0] * out, y: m.y + t.off[1] * out, z: m.z + t.off[2] * out });
        });
        const mx = (a.x + b.x + c.x) / 3, my = (a.y + b.y + c.y) / 3;
        [a, b, c] = [a, b, c].map((p) => ({ x: mx + (p.x - mx) * small, y: my + (p.y - my) * small, z: p.z }));
        shards.push([a, b, c, 4 * kept * (1 - kept) * 0.7]);
        spread = 0;
      }
      const m11 = ((b.x - a.x) * t.vy - (c.x - a.x) * t.uy) / t.det, m21 = ((c.x - a.x) * t.ux - (b.x - a.x) * t.vx) / t.det;
      const m12 = ((b.y - a.y) * t.vy - (c.y - a.y) * t.uy) / t.det, m22 = ((c.y - a.y) * t.ux - (b.y - a.y) * t.vx) / t.det;
      const mx = (a.x + b.x + c.x) / 3, my = (a.y + b.y + c.y) / 3;
      const wide = (p) => { const d = Math.hypot(p.x - mx, p.y - my) || 1; return [p.x + ((p.x - mx) / d) * spread, p.y + ((p.y - my) / d) * spread]; };
      g.save();
      g.beginPath();
      g.moveTo(...wide(a));
      g.lineTo(...wide(b));
      g.lineTo(...wide(c));
      g.closePath();
      g.clip();
      g.globalAlpha = Math.min(1, Math.max(0.45, 1 - depth / 320)) * Math.min(1, kept * 1.7);   // further away, fainter, like the lines
      g.transform(m11, m12, m21, m22, a.x - m11 * t.x0 - m21 * t.y0, a.y - m12 * t.x0 - m22 * t.y0);
      g.drawImage(this.picture, ...t.box, ...t.box);
      g.restore();
    }
    return shards;
  };

  // ---------- page ----------

  const engines = [];
  document.querySelectorAll("[data-wire]").forEach((box) => {
    const canvas = box.querySelector("canvas");
    const form = FORMS[box.dataset.wire];
    if (canvas && canvas.getContext && form) engines.push(new WireframeEngine(canvas, form(), box.dataset.paint));
  });
  if (!engines.length) return;

  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let last = 0, running = false;

  function tick(now) {
    if (calm.matches) { running = false; return; }
    const frames = last ? Math.min(3, (now - last) / (1000 / 60)) : 1;
    last = now;
    for (const e of engines) {
      if (!e.visible) continue;
      e.advance(frames);
      e.draw();
    }
    requestAnimationFrame(tick);
  }

  function start() {
    if (calm.matches) {
      engines.forEach((e) => e.draw());   // held at the angle it starts from
    } else if (!running) {
      running = true;
      last = 0;
      requestAnimationFrame(tick);
    }
  }

  const redraw = () => engines.forEach((e) => { e.resize(); e.draw(); });
  if ("ResizeObserver" in window) {
    const sizes = new ResizeObserver(redraw);
    engines.forEach((e) => sizes.observe(e.canvas));
  } else {
    addEventListener("resize", redraw);
  }
  if ("IntersectionObserver" in window) {
    const seen = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const e = engines.find((x) => x.canvas === entry.target);
        if (e) e.visible = entry.isIntersecting;
      }
    });
    engines.forEach((e) => seen.observe(e.canvas));
  }
  // the ink follows the light/dark switch
  new MutationObserver(() => engines.forEach((e) => { e.ink = inkNow(e.canvas); e.draw(); }))
    .observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  calm.addEventListener("change", start);
  start();
})();
