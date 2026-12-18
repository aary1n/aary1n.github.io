// Two things caught halfway between a picture and a line drawing: the butterfly at the top of the home page and the
// crane on the "you're early!" page. Each is held still, one end of it a black-and-white picture that has cracked into
// pieces. The pieces come away one by one, turning over in the light as they blow off, and where they have gone only an
// ink drawing of the thing is left. Decoration only. WebGL2, no library; without WebGL2 the box is left out.
//
// The pictures are really cut up: each is divided into Voronoi cells once, when the page loads, and every cell is a
// flat plate that keeps its own bit of the picture wherever it goes. What a plate is doing at any moment is worked out
// in the vertex shader from the time alone. A frame is three passes: the plates' shadows, the scene, then a lens blur
// for what is out of focus, with a little grain.
(() => {
  const box = document.querySelector("[data-fragments]");
  if (!box) return;

  // ---------- settings (lengths are in the shapes' own units; both are about 300 across their longest way) ----------

  const WIND = [0.92, -0.36]; // which way the pieces blow, on the screen: right and up
  const REACH = 270;          // how far they get, give or take
  const FLIGHT = 11;          // seconds they take over it, give or take
  const LIGHT = [-0.5, -0.62, -0.6];  // where the light is: left, up and towards us
  const BLUR = 5;             // px the lens softens things by when they are far out of focus; 0 for none
  const GRAIN = 0.07;
  const LINE = 1;             // px
  const FOV = 400;

  // ---------- cutting up ----------

  // the same numbers every visit
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

  const noise = (() => {      // smooth, -1..1
    const grid = Array.from({ length: 1024 }, () => random() * 2 - 1), ease = (t) => t * t * (3 - 2 * t);
    return (x, y) => {
      const i = Math.floor(x), j = Math.floor(y), fx = ease(x - i), fy = ease(y - j);
      const at = (a, b) => grid[((a & 31) + (b & 31) * 32)];
      return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy;
    };
  })();

  // a smooth curve through the points, as `n` short steps between each two (Catmull-Rom)
  const curve = (pts, n) => pts.flatMap((b, i) => {
    if (i + 1 === pts.length) return [b];
    const a = pts[Math.max(0, i - 1)], c = pts[i + 1], d = pts[Math.min(pts.length - 1, i + 2)];
    return Array.from({ length: n }, (_, j) => {
      const t = j / n;
      return [0, 1].map((k) => (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t) / 2);
    });
  });

  // plates: position, normal, the plate's middle, place in the picture, [seconds for one round, share of it spent in
  // place], four numbers of its own. `lines`: the two ends of each line, and how strong it is at each.
  const STRIDE = 17;

  const around = (m, middles) => middles.filter((q) => q !== m).map((q) => ({ q, d: Math.hypot(q[0] - m[0], q[1] - m[1]) })).sort((a, b) => a.d - b.d);
  // what of a flat shape is nearer the middle m than any other
  function nearest(m, others, poly) {
    for (const { q, d } of others) {
      if (!poly.length || d / 2 > Math.max(...poly.map((p) => Math.hypot(p[0] - m[0], p[1] - m[1])))) break;
      const nx = q[0] - m[0], ny = q[1] - m[1], k = (q[0] * q[0] + q[1] * q[1] - m[0] * m[0] - m[1] * m[1]) / 2;
      poly = clip(poly, nx, ny, k);
    }
    return poly;
  }
  // what of a flat shape is on the near side of the line nx * x + ny * y = k
  function clip(poly, nx, ny, k) {
    const kept = [];
    poly.forEach((p, i) => {
      const n = poly[(i + 1) % poly.length], dp = p[0] * nx + p[1] * ny - k, dn = n[0] * nx + n[1] * ny - k;
      if (dp <= 0) kept.push(p);
      if ((dp < 0 && dn > 0) || (dp > 0 && dn < 0)) { const t = dp / (dp - dn); kept.push([p[0] + (n[0] - p[0]) * t, p[1] + (n[1] - p[1]) * t]); }
    });
    return kept;
  }
  // a nick of three to five corners round m; many more small than large
  function crumb(m, scale) {
    const size = (0.7 + 3.6 * random() ** 3.2) * scale, corners = 3 + Math.floor(random() * 3), from = random() * 6.28;
    return Array.from({ length: corners }, (_, i) => {
      const a = from + ((i + 0.6 * random()) / corners) * 6.28, r = size * (0.7 + 0.5 * random());
      return [m[0] + r * Math.cos(a), m[1] + r * Math.sin(a)];
    });
  }

  // ---------- the butterfly: its left wings are the drawing (static/img/wing.webp, cut by tools/make_wing_texture.py) ----------

  const PLATES = 190;         // pieces each wing is cut into
  const FLECKS = 260;         // crumbs of each wing that blow off with them, from dust up to small shards
  const CENTRE = -40;         // where the breaking up is: 0 is the body, more is further into the painted side
  const BAND = 110;           // how wide a stretch is breaking up at once
  const SLANT = 0.83;         // how far the front leans from along the body: at 0.83 it runs straight up the screen
  const RAGGED = 40;          // how unevenly it eats into the wing: 0 is a straight front
  const FAINT = [0.5, 0.22];  // how strong the line drawing is by the body, and out at the wingtips
  const TILT = 0.95;          // how far down on it we look, in radians
  const TURN = -2.45;         // which way it faces: this is head to the top left
  const RAISED = 0.5;         // radians the wings are held up from flat
  const ZOOM = 1.3;
  const SHIFT = [-40, 34];    // how far right and down of the middle it sits

  // wings, flat: the vein tips from the front of the root round the margin to the back of it, as [out from the hinge,
  // along the body]. `outer` is the run of tips along the outside edge, which the line drawing scallops between them.
  // `art` is where the same points fall on the drawn wing in wing.webp, in its pixels: front of the root, each tip,
  // back of the root. They sit just outside the drawn edge, so its own ragged margin is what shows.
  const ART = [440, 270];
  const FORE = { root: [-24, -8], outer: [3, 8], tips: [
    [30, -52], [62, -80], [96, -102], [124, -112], [136, -96], [137, -72], [131, -48], [118, -26], [98, -10], [64, -5], [30, -5]],
    art: [[262, 15], [191, 38], [120, 73], [63, 112], [22, 155], [0, 197], [28, 233], [95, 236], [145, 234], [195, 225], [213, 155], [240, 90], [278, 37]] };
  const HIND = { root: [-6, 14], outer: [2, 9], tips: [
    [34, -8], [70, -6], [100, 4], [114, 24], [112, 48], [100, 70], [80, 86], [56, 92], [34, 84], [16, 62], [6, 36]],
    art: [[283, 38], [258, 67], [233, 107], [210, 165], [193, 225], [203, 252], [250, 268], [298, 273], [345, 267], [394, 244], [436, 205], [409, 127], [330, 73]] };
  const HINGE = 3.5;          // where the wings join the thorax, out from the midline
  const CAMBER = 7;           // how far the middle of a wing bows out of its plane
  const SCALLOP = 5;          // how far the line drawing's margin dips in between vein tips
  const RINGS = [0.5, 0.8];   // copies of the outline inside it: the cell by the body, the band near the edge

  // from the butterfly (x across the wings, z along the body with the head at -z, -y up out of its back) to where we
  // see it from (x right, y down, z away)
  const ct = Math.cos(TURN), st = Math.sin(TURN), cl = Math.cos(TILT), sl = Math.sin(TILT);
  const seen = ([x, y, z]) => {
    const z1 = z * ct + x * st;
    return [x * ct - z * st, y * cl - z1 * sl, z1 * cl + y * sl];
  };
  // a place on a wing's surface: u out, v along, w off the plane; side 1 is the butterfly's own left
  const cr = Math.cos(RAISED), sr = Math.sin(RAISED);
  const onWing = (side, u, v, w) => seen([side * (HINGE + u * cr - w * sr), -(u * sr + w * cr), v]);
  const offWing = (side, u, v, w) => seen([side * (u * cr - w * sr), -(u * sr + w * cr), v]);   // a direction, not a place
  // how much of the wing is left at a place on it, before any raggedness. 0: long gone; 1: not going anywhere
  const kept = (side, u, v) => (side * (HINGE + u) - SLANT * v - CENTRE) / BAND + 0.5;

  function butterfly() {
    const plates = [], lines = [];

    for (const side of [1, -1]) {
      for (const wing of [HIND, FORE]) {
        const [v0, v1] = wing.root, vc = (v0 + v1) / 2;
        const rim = [[0, v0], ...wing.tips, [0, v1]];
        const edge = curve(rim, 5), art = curve(wing.art, 5);   // the painted wing's outline; the line drawing keeps its corners
        const mid = [(art[0][0] + art[art.length - 1][0]) / 2, (art[0][1] + art[art.length - 1][1]) / 2];

        // the wing as a fan of triangles from the middle of its root. In each, `t` runs from 0 there to 1 at the rim.
        const fan = [];
        for (let i = 0; i + 1 < edge.length; i++) {
          const a = [edge[i][0], edge[i][1] - vc], b = [edge[i + 1][0], edge[i + 1][1] - vc], det = a[0] * b[1] - b[0] * a[1];
          if (Math.abs(det) < 1e-6) continue;
          const shares = (u, v) => [(u * b[1] - b[0] * (v - vc)) / det, (a[0] * (v - vc) - u * a[1]) / det];   // of a and of b
          fan.push({ corners: [[0, vc], edge[i], edge[i + 1]], slope: [(b[1] - a[1]) / det, (a[0] - b[0]) / det], shares,
            place: (u, v) => {
              const [p, q] = shares(u, v);
              return [(mid[0] + (art[i][0] - mid[0]) * p + (art[i + 1][0] - mid[0]) * q) / ART[0],
                (mid[1] + (art[i][1] - mid[1]) * p + (art[i + 1][1] - mid[1]) * q) / ART[1]];
            } });
        }
        const holds = (f, u, v) => { const [p, q] = f.shares(u, v); return p >= 0 && q >= 0 && p + q <= 1; };
        const inside = (u, v) => fan.some((f) => holds(f, u, v));
        // one plate, from flat bits of the wing, each with the triangle of the fan it lies in
        const add = (pieces, round, stays, own) => {
          const cut = pieces.map(({ f, poly }) => poly.map(([u, v]) => {
            const [p, q] = f.shares(u, v), t = Math.min(1, Math.max(0, p + q)), steep = CAMBER * 4 * (1 - 2 * t);
            return { at: onWing(side, u, v, CAMBER * 4 * t * (1 - t)), up: offWing(side, -steep * f.slope[0], -steep * f.slope[1], 1), uv: f.place(u, v) };
          })), all = cut.flat();
          if (!all.length) return;
          const middle = [0, 1, 2].map((i) => all.reduce((s, c) => s + c.at[i], 0) / all.length);
          for (const poly of cut) {
            for (let i = 1; i + 1 < poly.length; i++) {
              for (const c of [poly[0], poly[i], poly[i + 1]]) plates.push(...c.at, ...c.up, ...middle, ...c.uv, round, stays, ...own);
            }
          }
        };

        // the middles of the pieces: mostly the better spaced of two tries, sometimes just anywhere, so there are big and small ones
        const us = edge.map((p) => p[0]), vs = edge.map((p) => p[1]);
        const lo = [Math.min(...us), Math.min(...vs)], hi = [Math.max(...us), Math.max(...vs)], middles = [];
        while (middles.length < PLATES) {
          let best = null, gap = -1;
          for (let k = random() < 0.35 ? 1 : 0; k < 2; k++) {
            let p;
            do p = [lo[0] + random() * (hi[0] - lo[0]), lo[1] + random() * (hi[1] - lo[1])]; while (!inside(...p));
            const d = middles.reduce((m, q) => Math.min(m, Math.hypot(p[0] - q[0], p[1] - q[1])), 1e9);
            if (d > gap) { gap = d; best = p; }
          }
          middles.push(best);
        }

        for (const m of middles) {
          const others = around(m, middles);
          // 0: long gone; 1: not going anywhere; between: coming and going
          const left = kept(side, ...m) + (RAGGED * noise(m[0] / 26 + 5 * side, m[1] / 26) + 9 * (random() * 2 - 1)) / BAND;
          if (left <= 0) continue;
          const stays = left >= 1 ? 1 : 0.1 + 0.82 * left;
          const round = left >= 1 ? 1 : (FLIGHT * (0.75 + 0.5 * random())) / (1 - stays);
          const own = [random(), random(), random(), random()];

          // the piece: what of the wing is nearer this middle than any other
          const pieces = [];
          for (const f of fan) {
            const poly = nearest(m, others, f.corners);
            if (poly.length > 2) pieces.push({ f, poly });
          }
          add(pieces, round, stays, own);
        }

        // the crumbs: nicks of three to five corners, many more small than large. They are only there while in the air,
        // and start from where the wing is breaking up.
        for (let n = 0; n < FLECKS;) {
          const m = [lo[0] + random() * (hi[0] - lo[0]), lo[1] + random() * (hi[1] - lo[1])], f = fan.find((g) => holds(g, ...m));
          if (!f) continue;
          n++;
          const left = kept(side, ...m) + RAGGED * noise(m[0] / 26 + 5 * side, m[1] / 26) / BAND;
          if (left <= 0 || left >= 0.95) continue;
          const poly = crumb(m, 1);
          add([{ f, poly }], FLIGHT * (0.7 + 0.9 * random()), 0, [random(), random(), random(), random()]);
        }

        // the line drawing: the outline, smaller copies of it inside, and the veins that join them
        const at = (u, v, t) => ({ p: onWing(side, u * t, vc + (v - vc) * t, CAMBER * 4 * t * (1 - t)),
          s: (1 - Math.min(1, Math.max(0, (kept(side, u * t, vc + (v - vc) * t) - 0.62) / 0.36)))   // none under the part that stays whole
            * (FAINT[0] + (FAINT[1] - FAINT[0]) * Math.min(1, Math.hypot(u * t, v * t) / 150)) });
        const line = (a, b) => lines.push(...a.p, ...b.p, a.s, b.s);
        const rings = [...RINGS, 1].map((t) => rim.map(([u, v]) => at(u, v, t)));
        rings.forEach((ring, r) => ring.forEach((a, i) => {
          if (r) line(rings[r - 1][i], a);
          const j = i + 1;
          if (j >= ring.length) return;
          if (r === rings.length - 1 && i > wing.outer[0] && i <= wing.outer[1]) {
            const mu = (rim[i][0] + rim[j][0]) / 2, mv = (rim[i][1] + rim[j][1]) / 2, pull = 1 - SCALLOP / Math.hypot(mu, mv - vc);
            const dip = at(mu * pull, vc + (mv - vc) * pull, 1);
            line(a, dip);
            line(dip, ring[j]);
          } else {
            line(a, ring[j]);
          }
        }));
      }
    }

    // the body: round, as [along, how thick], shaded as ink (marked by a place in the drawing below 0)
    const girth = [[-42, 0], [-40, 2.2], [-36, 3.3], [-32, 2.6], [-30, 2.1], [-26, 4.2], [-18, 5.4], [-8, 5], [0, 3.2], [8, 3.6], [20, 4], [34, 3.2], [48, 1.8], [56, 0]];
    const ROUND = 14, ring = (k, i) => {
      const [z, r] = girth[k], a = (i / ROUND) * Math.PI * 2, before = girth[Math.max(0, k - 1)], after = girth[Math.min(girth.length - 1, k + 1)];
      return { at: seen([r * Math.cos(a), r * Math.sin(a), z]), up: seen([Math.cos(a), Math.sin(a), -(after[1] - before[1]) / (after[0] - before[0])]), uv: [-1 - i / ROUND, z / 100] };
    };
    for (let k = 0; k + 1 < girth.length; k++) {
      for (let i = 0; i < ROUND; i++) {
        const a = ring(k, i), b = ring(k, i + 1), c = ring(k + 1, i + 1), d = ring(k + 1, i);
        for (const q of [a, b, c, a, c, d]) plates.push(...q.at, ...q.up, 0, 0, 0, ...q.uv, 1, 1, 0, 0, 0, 0);
      }
    }
    for (const s of [1, -1]) {
      const feeler = [[1.5, -1, -38], [5, -4, -48], [10, -7, -59], [16, -9, -69], [20, -10, -76], [22.5, -10, -80]].map(([x, y, z]) => seen([s * x, y, z]));
      for (let i = 1; i < feeler.length; i++) lines.push(...feeler[i - 1], ...feeler[i], FAINT[0] + 0.1, FAINT[0] + 0.1);
    }
    return { plates, lines, sits: (w, h) => {
      const fit = Math.min(w / 480, h / 384), wide = Math.min(1, Math.max(0, (w / h - 1.35) / 0.4));   // on a phone there is no room to sit off to one side
      return { x: w / 2 + SHIFT[0] * fit * wide, y: h / 2 + SHIFT[1] * fit, fit: fit * ZOOM };
    } };
  }

  // ---------- the crane: its foot is the photograph (static/img/crane.webp, cut by tools/make_crane_texture.py) ----------

  // Everything here is in the photograph's own coordinates, 1400 to its height. From where we stand it looks exactly
  // as the photograph does, but it is not flat: every place in it is some way off along our line of sight, further the
  // higher it is and the further left, the jib further again, with the jib folded along its near corner into the two
  // faces of it that show. That is what the pieces come away from, what the lamp lights and what the lens focuses on.
  const CRANE_ART = [322, 540, 592, 1228];   // the part of the photograph in crane.webp: left, top, right, bottom
  const CRANE_UNIT = 0.29, CRANE_MIDDLE = [430, 719];
  const BARE = 590, WHOLE = 990;             // above the first it is all lines, below the second all photograph
  const CRANE_PLATES = 210, CRANE_FLECKS = 520;
  const CRANE_NEAR = -40;     // how far off its foot is: 0 is where the lens is sharpest
  const CRANE_RISE = 0.4;     // how much further off it gets for each unit up
  const CRANE_TURN = 0.3;     // and for each unit to the left
  const CRANE_SWING = 0.45;   // and how much more again the jib does, for each unit left of its foot
  const CRANE_FOOT = 458;     // where the jib's foot is, across the photograph
  const CRANE_FOLD = 0.6;     // how sharply the jib's two faces fall away from its near corner: 0 is flat
  const CRANE_ROUND = 1;      // how far round from the lamp the right-hand edge of each solid part is turned: 0 is flat
  // the solid parts: the pedestal, the machinery house and the cab, as [left, right, top, bottom]
  const CRANE_SOLIDS = [[427, 497, 1083, 1228], [502, 590, 1012, 1086], [373, 418, 1049, 1083]];

  function crane(picture) {
    const plates = [], lines = [], [x0, y0, x1, y1] = CRANE_ART, U = CRANE_UNIT;
    // the jib: four long tubes, of which the middle two run together halfway down. Each is listed from the tip.
    const L = [[281, 254], [285, 300], [290, 340], [296, 378], [305, 421], [314, 476], [320, 502], [327, 533], [334, 566], [341, 602], [349, 644], [360, 688], [370, 733], [380, 778], [391, 823], [402, 868], [412, 914], [423, 959], [434, 996]];
    const M = [[286, 232], [291, 258], [298, 305], [306, 362], [313, 418], [326, 468], [334, 496], [342, 525], [351, 558], [361, 594], [373, 640], [384, 684], [394, 728], [404, 773], [415, 818], [426, 860], [437, 908], [448, 953], [460, 990]];
    const N = [[288, 236], [299, 290], [306, 318], [313, 352], [321, 384], [330, 420], [341, 472], [346, 499], [352, 530], [359, 562], [367, 599], ...M.slice(10)];
    const R = [[298, 234], [304, 266], [312, 300], [318, 324], [324, 348], [328, 368], [335, 398], [343, 425], [354, 465], [362, 492], [369, 522], [377, 553], [386, 590], [396, 629], [407, 675], [418, 720], [430, 765], [440, 811], [450, 856], [461, 903], [472, 949], [482, 985]];
    const LOW = 4;   // where in L and M the lower jib starts: below there its faces have rungs
    const across = (tube, y) => {   // how far across the photograph a tube is, at a height
      const i = Math.min(tube.length - 2, Math.max(0, tube.findIndex((q) => q[1] > y) - 1)), a = tube[i], b = tube[i + 1];
      return y > tube[tube.length - 1][1] ? tube[tube.length - 1][0] : a[0] + (b[0] - a[0]) * Math.min(1, Math.max(0, (y - a[1]) / (b[1] - a[1])));
    };
    const clamp = (v) => Math.min(1, Math.max(0, v));
    // how much a place belongs to the jib: all of it out to the right-hand tube, then less, so the sheet bends and doesn't tear
    const belongs = (x, y) => clamp(1 - (x - across(R, y) - 12) / 30) * clamp((1045 - y) / 50);
    // the jib's near corner, and where its two faces meet the sheet again on either side
    const corner = (y) => (across(M, y) + across(N, y)) / 2, half = (y) => Math.max(6, (across(R, y) - across(L, y)) / 2);
    const CREASES = [(y) => corner(y) - half(y), corner, (y) => corner(y) + half(y)];
    // how far a place on the jib stands out of the sheet towards us (so below 0), and how far the face there is turned
    // from the lamp: that is up on our left, so the left face is lit as the photograph has it and the right is in shade
    const fold = (x, y) => {
      const out = Math.abs(x - corner(y));
      return out < half(y) ? [CRANE_FOLD * (out - half(y)), x > corner(y) ? CRANE_FOLD : 0] : [0, 0];
    };
    // how far off a place in the photograph is. `jib`: all of it or none, where that is known
    const depth = (x, y, jib) => {
      const w = jib === undefined ? belongs(x, y) : +jib;
      return CRANE_NEAR + ((y1 - y) * CRANE_RISE + (CRANE_FOOT - x) * (CRANE_TURN + CRANE_SWING * w) + fold(x, y)[0] * w) * U;
    };
    // a place that far off which we see just where the photograph has it
    const place = (x, y, z) => [(x - CRANE_MIDDLE[0]) * U * (1 + z / FOV), (y - CRANE_MIDDLE[1]) * U * (1 + z / FOV), z];
    const at = (x, y, jib) => place(x, y, depth(x, y, jib));
    // how far a place on a solid part is turned from the lamp: not at all on its left half, more and more across its right
    const shaded = (x, y) => {
      const solid = CRANE_SOLIDS.find(([a, b, c, d]) => x >= a && x <= b && y >= c && y <= d);
      return solid ? CRANE_ROUND * Math.max(0, (2 * x - solid[0] - solid[1]) / (solid[1] - solid[0])) ** 2 : 0;
    };
    // which way a piece faces the lamp at a place on it, given how it leans and how its part of the jib is folded
    const facing = (x, y, lean, folded) => [lean[0] + folded + shaded(x, y), lean[1], -1];

    const left = (x, y) => (y - BARE) / (WHOLE - BARE) + 0.26 * noise(x / 45, y / 45);   // as for the wings

    // where in the picture there is any crane, so that pieces are only cut from it
    const W = (x1 - x0) / 2, H = (y1 - y0) / 2, small = document.createElement("canvas"), g = small.getContext("2d", { willReadFrequently: true });
    small.width = W;
    small.height = H;
    g.drawImage(picture, 0, 0, W, H);
    const data = g.getImageData(0, 0, W, H).data;
    const ink = (x, y) => x > x0 && x < x1 && y > y0 && y < y1 && data[(Math.floor((y - y0) / 2) * W + Math.floor((x - x0) / 2)) * 4 + 3] > 110;
    const pick = (test) => { for (;;) { const x = x0 + random() * (x1 - x0), y = y0 + random() * (y1 - y0); if (ink(x, y) && test(x, y)) return [x, y]; } };

    // one plate, turning about m; `from` is how far away in the picture its paint comes from
    const add = (poly, m, round, stays, own, from = [0, 0]) => {
      const lean = stays < 1 ? [(own[1] - 0.5) * 0.3, (own[2] - 0.5) * 0.3] : [0, 0];   // loose ones sit a little crooked to the light
      const middle = at(...m), ys = poly.map((q) => q[1]), top = Math.min(...ys), end = Math.max(...ys);
      // a piece that lies across a crease is cut along it, so that each part of it is flat
      let parts = [poly];
      if (end - top > 0.5 && poly.some((q) => belongs(...q) > 0)) {
        for (const crease of CREASES) {
          const nx = end - top, ny = crease(top) - crease(end), k = nx * crease(top) + ny * top;
          parts = parts.flatMap((q) => [clip(q, nx, ny, k), clip(q, -nx, -ny, -k)]).filter((q) => q.length > 2);
        }
      }
      for (const part of parts) {
        const mx = part.reduce((s, q) => s + q[0], 0) / part.length, my = part.reduce((s, q) => s + q[1], 0) / part.length;
        const folded = fold(mx, my)[1] * belongs(mx, my);
        for (let i = 1; i + 1 < part.length; i++) {
          for (const [x, y] of [part[0], part[i], part[i + 1]]) {
            plates.push(...at(x, y), ...facing(x, y, lean, folded), ...middle, (x + from[0] - x0) / (x1 - x0), (y + from[1] - y0) / (y1 - y0), round, stays, ...own);
          }
        }
      }
    };

    const middles = [];
    while (middles.length < CRANE_PLATES) {
      let best = null, gap = -1;
      for (let k = random() < 0.3 ? 1 : 0; k < 3; k++) {
        const p = pick(() => true), d = middles.reduce((m, q) => Math.min(m, Math.hypot(p[0] - q[0], p[1] - q[1])), 1e9);
        if (d > gap) { gap = d; best = p; }
      }
      middles.push(best);
    }
    for (const m of middles) {
      const here = left(...m) + 0.05 * (random() * 2 - 1), own = [random(), random(), random(), random()];
      if (here <= 0) continue;
      const stays = here >= 1 ? 1 : 0.1 + 0.82 * here, round = here >= 1 ? 1 : (FLIGHT * (0.75 + 0.5 * random())) / (1 - stays);
      let poly = Array.from({ length: 10 }, (_, i) => [m[0] + 55 * Math.cos(i * 0.6283), m[1] + 55 * Math.sin(i * 0.6283)]);
      poly = clip(clip(clip(clip(poly, -1, 0, -x0), 1, 0, x1), 0, -1, -y0), 0, 1, y1);
      add(nearest(m, around(m, middles), poly), m, round, stays, own);
    }
    // the crumbs come off wherever it is breaking up, but are cut from the solid steel lower down: a crumb of lattice
    // is mostly sky
    const steel = (x, y) => y > 1000 && [[-7, 0], [7, 0], [0, -7], [0, 7]].every(([a, b]) => ink(x + a, y + b));
    for (let n = 0; n < CRANE_FLECKS; n++) {
      const m = pick((x, y) => { const here = left(x, y); return here > 0 && here < 0.95; }), s = pick(steel);
      add(crumb(m, 0.85 / U), m, FLIGHT * (0.7 + 0.9 * random()), 0, [random(), random(), random(), random()], [s[0] - m[0], s[1] - m[1]]);
    }

    // the line drawing, traced from the photograph. It gives way to the photograph further down, and is fainter
    // towards the tip of the jib.
    const strength = (y) => (1 - Math.min(1, Math.max(0, ((y - BARE) / (WHOLE - BARE) - 0.4) / 0.4))) * (0.42 + 0.22 * Math.min(1, Math.max(0, (y - 210) / 450)));
    const onJib = (x, y) => at(x, y, true), onRest = (x, y) => at(x, y, false);
    // lines are drawn fainter the further off they are, which these are not meant to be: they keep the tone they are given
    const toned = (p, s) => s / Math.min(1.2, Math.max(0.6, 1 - p[2] / 400));
    const stroke = (a, b, sa, sb) => lines.push(...a, ...b, toned(a, sa), toned(b, sb));
    const run = (pts, by = 1, even = 0, to = onJib) => { for (let i = 1; i < pts.length; i++) stroke(to(...pts[i - 1]), to(...pts[i]), even || strength(pts[i - 1][1]) * by, even || strength(pts[i][1]) * by); };
    const mid = (a, b, t = 0.5) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

    run(L);
    run(M);
    run(N.slice(0, 12));
    run(R);
    // its two faces: a rung at each joint, and braces from the middle of the rung and across
    const face = (A, B) => {
      for (let k = 1; k < A.length; k++) {
        const rung = mid(A[k], B[k]);
        run([A[k], B[k]]);
        run([B[k - 1], rung, A[k - 1]], 0.85);
        run([B[k - 1], mid(A[k - 1], A[k], 0.52), B[k]], 0.85);
      }
    };
    face(L.slice(LOW), M.slice(LOW));
    face(N.slice(5), R.slice(7));
    // nearer the tip the braces just zigzag
    const zigzag = (A, B) => A.forEach((a, k) => { run([B[k], a], 0.85); if (k + 1 < B.length) run([a, B[k + 1]], 0.85); });
    zigzag([[282, 262], [284, 284], [287, 298], [290, 320], [293, 344], [296, 370], [300, 398], [303, 418]], [[291, 258], [293, 272], [297, 290], [299, 308], [302, 332], [306, 362], [310, 392], [313, 418]]);
    zigzag([[303, 266], [308, 282], [312, 300], [318, 330], [324, 348], [329, 372], [335, 398], [341, 416]], [[294, 258], [297, 277], [300, 293], [306, 318], [313, 352], [319, 376], [325, 400], [330, 420]]);
    // the head, the spreader partway down, the hoist ropes with the hook, and the stays
    run([[276, 222], [284, 214], [294, 214], [297, 232], [298, 240], [288, 238], [285, 247], [280, 251], [271, 247], [277, 242], [276, 222]]);
    run([[284, 214], [287, 236]]);
    run([[277, 222], [267, 219]]);
    run([[283, 216], [278, 211]]);
    run([[302, 422], [303, 417], [327, 410], [343, 405], [349, 406], [351, 411], [347, 417], [340, 421], [302, 422]]);
    // the ropes hang straight down from the head, as far off as it is
    const hung = (x, y) => place(x, y, depth(278, 250, true));
    run([[275, 250], [273, 430], [269, 884]], 1, 0.3, hung);
    run([[282, 285], [280, 430], [272, 884]], 1, 0.3, hung);
    run([[266, 884], [275, 884], [274, 892], [267, 892], [266, 884]], 1, 0.6, hung);
    run([[271, 892], [270, 982]], 1, 0.6, hung);
    // the stays run from the jib to the frame
    for (const [from, to] of [[[345, 418], [457, 810]], [[346, 418], [459, 810]], [[347, 417], [466, 807]], [[349, 416], [474, 783]], [[350, 414], [482, 790]], [[351, 411], [488, 792]]]) {
      const a = onJib(...from), b = onRest(...to);
      for (let i = 0; i < 3; i++) {
        stroke(a.map((v, k) => v + (b[k] - v) * i / 3), a.map((v, k) => v + (b[k] - v) * (i + 1) / 3),
          strength(mid(from, to, i / 3)[1]) * 0.55, strength(mid(from, to, (i + 1) / 3)[1]) * 0.55);
      }
    }
    // the frame that holds the stays
    run([[445, 817], [462, 808], [478, 793], [487, 792], [494, 806], [496, 826], [514, 829], [508, 835], [442, 839]], 1, 0, onRest);
    run([[457, 840], [463, 960], [467, 1000]], 1, 0, onRest);
    run([[470, 836], [473, 960], [475, 1000]], 1, 0, onRest);
    run([[483, 834], [487, 960], [489, 1000]], 1, 0, onRest);
    run([[492, 834], [496, 960], [497, 1000]], 1, 0, onRest);
    run([[494, 838], [538, 996]], 1, 0, onRest);
    run([[502, 836], [546, 996]], 1, 0, onRest);
    run([[495, 905], [516, 1000]], 1, 0, onRest);
    run([[498, 893], [510, 886]], 1, 0, onRest);
    run([[503, 939], [524, 934], [499, 893], [502, 939]], 1, 0, onRest);
    run([[514, 977], [534, 971], [514, 938], [514, 977]], 1, 0, onRest);

    return { plates, lines, soft: 1, sits: (w, h) => {
      const fit = Math.min(h / 326, w / 290);
      return { x: w / 2 - 9 * fit, y: h / 2 + 8 * fit, fit };
    } };
  }

  // ---------- shaders ----------

  const HEAD = `#version 300 es
    precision highp float;
    uniform vec2 uSize;      // the canvas, in CSS px
    uniform vec2 uMiddle;    // where the thing's middle is on it
    uniform float uFit;      // px a unit
    uniform vec3 uLight;
    vec4 onScreen(vec3 p) {  // p: right, down, away
      float d = ${FOV}. + p.z;
      vec2 c = (2. * uMiddle / uSize - 1.) * d + 2. * p.xy * uFit * ${FOV}. / uSize;
      return vec4(c.x, -c.y, (d * 1100. - 2. * 100. * 1000.) / 900., d);
    }
    vec3 inLight(vec3 p) {   // 0..1 across the shadow map, and how far from the light
      vec3 z = -normalize(uLight), x = normalize(cross(vec3(0., 1., 0.), z)), y = cross(z, x);
      return vec3(dot(p, x), dot(p, y), dot(p, z)) / 560. + .5;
    }
    float blurAt(float z) { return clamp((abs(z) - 95.) / 130., 0., 1.); }
    float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float soft(vec2 p) {
      vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
    }`;

  // where a plate is now: in place, then off downwind, turning over, until it crumbles; then it grows back
  const PLATE_VS = `${HEAD}
    layout(location = 0) in vec3 aAt;
    layout(location = 1) in vec3 aUp;
    layout(location = 2) in vec3 aMiddle;
    layout(location = 3) in vec2 aArt;
    layout(location = 4) in vec2 aRound;
    layout(location = 5) in vec4 aOwn;
    uniform float uTime;
    uniform bool uShadow;
    out vec3 vAt; out vec3 vUp; out vec3 vLit; out vec2 vArt; out float vWorn; out float vAloft;
    vec3 turned(vec3 v, vec3 k, float a) { return v * cos(a) + cross(k, v) * sin(a) + k * dot(k, v) * (1. - cos(a)); }
    void main() {
      vec3 p = aAt, up = aUp;
      vWorn = 0.; vAloft = 0.;
      if (aRound.y < 1.) {
        float now = fract(uTime / aRound.x + aOwn.x), u = max(0., (now - aRound.y) / (1. - aRound.y));
        vWorn = u > 0. ? smoothstep(.62, 1., u) * step(.01, aRound.y) : 1. - min(1., now * aRound.x / 1.6);
        vAloft = max(smoothstep(0., .12, u), 1. - smoothstep(.2, .65, aRound.y));   // or among the last few left on the bare side
        float far = ${REACH}. * (.65 + .7 * aOwn.y) * u * (.3 + .7 * u);
        vec3 wind = normalize(vec3(${WIND[0]}, ${WIND[1]}, 0.));
        vec3 off = wind * far + vec3(-wind.y, wind.x, 0.) * far * (aOwn.z - .5) * .62;
        off.z += far * (aOwn.w - .5) * 1.5 - 12. * smoothstep(0., .2, u);
        off += vec3(sin(u * 7. + aOwn.y * 6.), cos(u * 6. + aOwn.z * 6.) - cos(aOwn.z * 6.), 0.) * 8. * u;
        vec3 axis = normalize(vec3(aOwn.y - .5, aOwn.z - .5, (aOwn.w - .5) * .7) + .001);
        float a = u * (1. + u) * (2. + 4. * fract(aOwn.x * 7.3));
        float size = (.93 + .07 * aRound.y) * (1. - .4 * u);   // where it is cracking the cracks show
        if (aRound.y < .01) size = smoothstep(0., .04, u) * (1. - smoothstep(.55, 1., u));   // a crumb just dwindles
        p = aMiddle + turned((aAt - aMiddle) * size, axis, a) + off;
        up = turned(aUp, axis, a);
      }
      vAt = p; vUp = up; vArt = aArt; vLit = inLight(p);
      gl_Position = uShadow ? vec4(vLit * 2. - 1., 1.) : onScreen(p);
    }`;

  // a hard edge through a smooth noise, so a plate crumbles or grows back instead of fading
  const WEAR = `
    float left(vec2 art, float worn) {
      if (worn <= 0.) return 1.;
      float n = soft(art * vec2(440., 270.) / 7.) * .8 + soft(art * vec2(440., 270.) / 3.) * .2;
      return step(worn * 1.1 - .05, n);
    }`;

  const SHADOW_FS = `${HEAD}${WEAR}
    uniform sampler2D uArt;
    in vec3 vAt; in vec3 vUp; in vec3 vLit; in vec2 vArt; in float vWorn; in float vAloft;
    void main() { if (vArt.x >= 0. && (texture(uArt, vArt).a < .5 || left(vArt, vWorn) < .5)) discard; }`;

  const PLATE_FS = `${HEAD}${WEAR}
    uniform sampler2D uArt;
    uniform highp sampler2DShadow uShade;
    uniform float uLift;     // how light the drawing's blackest black is, so it doesn't sink into a dark page
    uniform float uAmbient;
    uniform float uTone;     // below 1 brings up the picture's darker greys
    uniform vec3 uTint;      // the colour of its whites
    uniform vec2 uLoose;     // how bright loose pieces are, and how hard their brightest parts are held back
    in vec3 vAt; in vec3 vUp; in vec3 vLit; in vec2 vArt; in float vWorn; in float vAloft;
    layout(location = 0) out vec4 oColour;
    layout(location = 1) out vec4 oBlur;
    void main() {
      vec4 art = vec4(vec3(.05 + .10 * soft(vec2(vArt.x * 60., vArt.y * 90.))), 1.);
      if (vArt.x >= 0.) {
        art = texture(uArt, vArt);
        if (art.a < .08 || left(vArt, vWorn) < .5) discard;
        art.rgb /= art.a;
      }
      vec3 paint = mix(vec3(uLift), vec3(1.), pow(dot(art.rgb, vec3(.3, .59, .11)), uTone)) * uTint;

      vec3 V = normalize(vec3(0., 0., -${FOV}.) - vAt), L = normalize(uLight), N = normalize(vUp);
      if (dot(N, V) < 0.) N = -N;
      // brushwork catches the light a little unevenly
      float relief = dot(art.rgb, vec3(.333));
      N = normalize(N + .35 * vec3(dFdx(relief), dFdy(relief), 0.));
      vec3 H = normalize(L + V);
      float nl = max(dot(N, L), 0.), nv = max(dot(N, V), .05), nh = max(dot(N, H), 0.), vh = max(dot(V, H), 0.);

      float shade = 0.;
      for (int i = 0; i < 9; i++) shade += texture(uShade, vec3(vLit.xy + vec2(i % 3 - 1, i / 3 - 1) * .0022, vLit.z - .006));
      shade = mix(1., shade / 9., .8);

      float a2 = .16, d = nh * nh * (a2 - 1.) + 1.;      // a fairly rough varnish
      float k = .3, shine = a2 / (3.1416 * d * d) * (.05 + .95 * pow(1. - vh, 5.)) / (4. * (nl * (1. - k) + k) * (nv * (1. - k) + k));
      vec3 c = paint * (uAmbient * (.85 - .15 * N.y) + (1.12 - uAmbient * .55) * nl * shade) + shine * nl * shade * (1. - .35 * vAloft);
      c = mix(c, c * uLoose.x / (1. + uLoose.y * c), vAloft);   // loose and stray pieces are held back, so the wing stays the brightest thing
      oColour = vec4(min(c, 1.) * art.a, art.a);
      oBlur = vec4(blurAt(vAt.z) * art.a, 0., 0., art.a);
    }`;

  const LINE_VS = `${HEAD}
    layout(location = 0) in vec3 aFrom;
    layout(location = 1) in vec3 aTo;
    layout(location = 2) in vec2 aStrength;
    out float vStrength; out float vZ; out float vSide;
    void main() {
      float end = float(gl_VertexID / 2), side = float(gl_VertexID % 2) * 2. - 1.;
      vec3 back = vec3(0., 0., 1.2);   // just behind the plates, so they cover it
      vec4 a = onScreen(aFrom + back), b = onScreen(aTo + back), p = mix(a, b, end);
      vec2 way = (b.xy / b.w - a.xy / a.w) * uSize;
      way /= max(length(way), 1e-4);
      p.xy += vec2(-way.y, way.x) * side * ${(LINE + 1).toFixed(2)} / uSize * p.w;
      vStrength = mix(aStrength.x, aStrength.y, end); vZ = mix(aFrom.z, aTo.z, end); vSide = side;
      gl_Position = p;
    }`;
  const LINE_FS = `${HEAD}
    uniform vec3 uInk;
    uniform float uSoft;     // how far lines go out of focus with distance: 0, not at all
    in float vStrength; in float vZ; in float vSide;
    layout(location = 0) out vec4 oColour;
    layout(location = 1) out vec4 oBlur;
    void main() {
      float a = vStrength * smoothstep(1., ${(Math.max(0, LINE - 1) / (LINE + 1)).toFixed(3)}, abs(vSide)) * clamp(1. - vZ / 400., .6, 1.2);
      oColour = vec4(uInk * a, a);
      oBlur = vec4(blurAt(vZ) * uSoft * a, 0., 0., a);
    }`;

  const LENS_VS = `#version 300 es
    void main() { gl_Position = vec4(vec2(gl_VertexID % 2, gl_VertexID / 2) * 4. - 1., 0., 1.); }`;
  // each place gathers what is near enough to have been blurred onto it
  const LENS_FS = `#version 300 es
    precision highp float;
    uniform sampler2D uScene, uBlur;
    uniform float uReach;    // device px
    uniform float uGrain;
    out vec4 oColour;
    const int N = 24;
    float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    void main() {
      ivec2 at = ivec2(gl_FragCoord.xy), end = textureSize(uScene, 0) - 1;
      vec4 c = texelFetch(uScene, at, 0), sum = c;
      vec2 own = texelFetch(uBlur, at, 0).rg;
      if (uReach > 0.) {
        vec4 s[N]; float b[N]; float r[N]; float most = 0.;
        for (int i = 0; i < N; i++) {
          r[i] = sqrt((float(i) + .5) / float(N)) * uReach;
          float t = float(i) * 2.39996;
          ivec2 q = clamp(at + ivec2(round(vec2(cos(t), sin(t)) * r[i])), ivec2(0), end);
          s[i] = texelFetch(uScene, q, 0);
          b[i] = s[i].a > .01 ? texelFetch(uBlur, q, 0).r / s[i].a * uReach : 0.;
          most = max(most, b[i]);
        }
        float total = 1.;
        for (int i = 0; i < N; i++) {
          float w = smoothstep(r[i] - 1., r[i] + 1., mix(most, b[i], s[i].a));
          sum += s[i] * w; total += w;
        }
        sum /= total;
      }
      sum.rgb = clamp(sum.rgb + (hash(gl_FragCoord.xy + .5) - .5) * uGrain * sum.a, 0., sum.a);
      oColour = sum;
    }`;

  // ---------- drawing ----------

  const canvas = box.querySelector("canvas");
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, powerPreference: "low-power" });
  if (!gl) { box.hidden = true; return; }

  const form = { butterfly, crane }[box.dataset.fragments];
  let made = null;   // the shape cut up, once its picture is here
  const picture = new Image();
  let kit = null, size = null, seconds = 30, visible = true, running = false, last = 0;   // 30: well under way from the start

  function program(vs, fs) {
    const p = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(kind);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    const at = {};
    return { use: () => gl.useProgram(p), at: (name) => (name in at ? at[name] : (at[name] = gl.getUniformLocation(p, name))) };
  }

  function vertices(data, parts, stride, each) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    let offset = 0;
    parts.forEach((n, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride * 4, offset * 4);
      gl.vertexAttribDivisor(i, each);
      offset += n;
    });
    return vao;
  }

  const SHADOWS = 1024;
  function setUp() {
    kit = { plate: program(PLATE_VS, PLATE_FS), shadow: program(PLATE_VS, SHADOW_FS), line: program(LINE_VS, LINE_FS), lens: program(LENS_VS, LENS_FS) };
    kit.plates = vertices(new Float32Array(made.plates), [3, 3, 3, 2, 2, 4], STRIDE, 0);
    kit.lines = vertices(new Float32Array(made.lines), [3, 3, 2], 8, 1);
    kit.none = gl.createVertexArray();

    kit.art = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, kit.art);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    kit.shade = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, kit.shade);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOWS, SHADOWS);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    kit.shadeInto = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, kit.shadeInto);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, kit.shade, 0);
    size = null;
  }

  // the scene is drawn with its edges smoothed (4 samples a pixel) into two pictures: its colours, and how out of focus
  // each place is. Those are then copied to textures the lens can read.
  function fitTo() {
    const ratio = Math.min(2, Math.max(1.5, window.devicePixelRatio || 1));
    const w = box.clientWidth, h = box.clientHeight, W = Math.round(w * ratio), H = Math.round(h * ratio);
    if (!W || !H) return false;
    if (size && size.W === W && size.H === H) return true;
    if (size) {
      size.textures.forEach((t) => gl.deleteTexture(t));
      size.buffers.forEach((b) => gl.deleteRenderbuffer(b));
      [size.into, ...size.out].forEach((f) => gl.deleteFramebuffer(f));
    }
    canvas.width = W;
    canvas.height = H;
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES)), into = gl.createFramebuffer(), buffers = [], textures = [], out = [];
    const buffer = (format, where) => {
      const b = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, b);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, W, H);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, where, gl.RENDERBUFFER, b);
      buffers.push(b);
    };
    gl.bindFramebuffer(gl.FRAMEBUFFER, into);
    buffer(gl.RGBA8, gl.COLOR_ATTACHMENT0);
    buffer(gl.RGBA8, gl.COLOR_ATTACHMENT1);
    buffer(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT);
    for (let i = 0; i < 2; i++) {
      const t = gl.createTexture(), f = gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      textures.push(t);
      out.push(f);
    }
    size = { w, h, W, H, ratio, into, out, buffers, textures };
    return true;
  }

  // the colours that differ between dark and light, from site.css
  let look = null;
  function readLook() {
    const style = getComputedStyle(box), read = (name) => style.getPropertyValue(name).split(",").map(Number);
    look = { ink: read("--wire-ink").map((v) => v / 255), lift: read("--paint-lift")[0], ambient: read("--paint-ambient")[0], tone: read("--paint-tone")[0], tint: read("--paint-tint"), loose: read("--paint-loose") };
  }

  function draw() {
    if (!kit || gl.isContextLost() || !fitTo()) return;
    const { w, h, W, H, ratio } = size, { x, y, fit } = made.sits(w, h);
    const common = (p) => {
      p.use();
      gl.uniform2f(p.at("uSize"), w, h);
      gl.uniform2f(p.at("uMiddle"), x, y);
      gl.uniform1f(p.at("uFit"), fit);
      gl.uniform3fv(p.at("uLight"), LIGHT);
      gl.uniform1f(p.at("uTime"), seconds);
      gl.uniform1i(p.at("uArt"), 0);
      gl.uniform1i(p.at("uShade"), 1);
    };
    const count = made.plates.length / STRIDE;

    // shadows
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, kit.art);
    gl.bindFramebuffer(gl.FRAMEBUFFER, kit.shadeInto);
    gl.viewport(0, 0, SHADOWS, SHADOWS);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    common(kit.shadow);
    gl.uniform1i(kit.shadow.at("uShadow"), 1);
    gl.bindVertexArray(kit.plates);
    gl.drawArrays(gl.TRIANGLES, 0, count);

    // the scene
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, kit.shade);
    gl.bindFramebuffer(gl.FRAMEBUFFER, size.into);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    common(kit.plate);
    gl.uniform1i(kit.plate.at("uShadow"), 0);
    gl.uniform1f(kit.plate.at("uLift"), look.lift);
    gl.uniform1f(kit.plate.at("uAmbient"), look.ambient);
    gl.uniform1f(kit.plate.at("uTone"), look.tone);
    gl.uniform3fv(kit.plate.at("uTint"), look.tint);
    gl.uniform2fv(kit.plate.at("uLoose"), look.loose);
    gl.drawArrays(gl.TRIANGLES, 0, count);
    gl.depthMask(false);
    common(kit.line);
    gl.uniform3fv(kit.line.at("uInk"), look.ink);
    gl.uniform1f(kit.line.at("uSoft"), made.soft || 0);
    gl.bindVertexArray(kit.lines);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, made.lines.length / 8);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, size.into);
    size.out.forEach((f, i) => {
      gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, f);
      gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    });

    // the lens
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    kit.lens.use();
    size.textures.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
    gl.uniform1i(kit.lens.at("uScene"), 0);
    gl.uniform1i(kit.lens.at("uBlur"), 1);
    gl.uniform1f(kit.lens.at("uReach"), BLUR * ratio * Math.min(1, fit));
    gl.uniform1f(kit.lens.at("uGrain"), GRAIN);
    gl.bindVertexArray(kit.none);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ---------- page ----------

  const calm = matchMedia("(prefers-reduced-motion: reduce)");   // then it is one still picture
  function tick(now) {
    if (calm.matches || !visible || !kit) { running = false; return; }
    seconds += last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    draw();
    requestAnimationFrame(tick);
  }
  function start() {
    draw();
    if (running || calm.matches || !visible || !kit) return;
    running = true;
    last = 0;
    requestAnimationFrame(tick);
  }

  picture.onload = () => { made = form(picture); readLook(); setUp(); start(); };
  picture.src = box.dataset.art;
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); kit = null; });
  canvas.addEventListener("webglcontextrestored", () => { size = null; setUp(); start(); });
  new ResizeObserver(draw).observe(box);
  new IntersectionObserver((entries) => { visible = entries[entries.length - 1].isIntersecting; start(); }).observe(box);
  new MutationObserver(() => { readLook(); draw(); }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  calm.addEventListener("change", start);
})();
