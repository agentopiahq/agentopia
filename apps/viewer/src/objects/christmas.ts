import { INK, Iso, V2, V3, ellipse, lift, plane } from '../kit/iso';
import { MAT, Mat, matOf, mix } from '../kit/palette';
import { CHANNELS } from '../lights';
import { Bulb, OfficeObject, box3 } from './types';
import { WINDOW } from './wall';

/**
 * The Christmas theme's decorations: strings of fairy lights swagged along
 * the walls, a wreath for every window (and one for the door), and the tree,
 * with its star, its baubles and a few presents round its foot.
 *
 * Built to the avatar like everything else in the office: the tree stands a
 * head taller than it, a present is a box it could carry in both mittens, a
 * wreath is as wide as its head, and a bauble sits in its palm.
 */

const TAU = Math.PI * 2;

/** The season's materials. */
export const FESTIVE = {
  red: { l: '#ee6a5c', m: '#d8453d', d: '#a32f2c' },
  pine: { l: '#63b36a', m: '#3f8f52', d: '#2a6a40' },
  gold: { l: '#fbe189', m: '#f3bf3f', d: '#bb8a1f' },
  snow: { l: '#ffffff', m: '#f4f1e8', d: '#d3cdbf' },
  blue: { l: '#8fc0f2', m: '#5b97dd', d: '#3b6fb0' },
} as const satisfies Record<string, Mat>;

/** The colours a string of lights runs through, bulb by bulb: one per channel. */
export const BULB_COLOURS = ['#f0483e', '#f7c948', '#46b866', '#4f9bf0'] as const;

/** A bulb as it is drawn, unlit: its own colour, gone dull. The office lights it over this. */
const unlit = (color: string): Mat => matOf(mix(color, '#4a4038', 0.42), 0.14, 0.32);

// ---- string lights ---------------------------------------------------------

/** The wire: how high its ends are hooked, how far it sags, and how far off the wall it hangs. */
const WIRE = { top: 2.63, sag: 0.24, y: 0.08 } as const;
/** How far apart the bulbs hang along a string, in tiles, and how big one is. */
const BULB_GAP = 0.25;
export const BULB_R = 0.058;
const WIRE_GREEN = '#2f4a3a';

/**
 * One swag of fairy lights along a wall, hook to hook: a dark green wire
 * hung from the cornice, sagging in the middle, a fat bulb every quarter
 * tile. Authored like everything on a wall: the wall is the local plane
 * y = 0, the origin on the floor under the swag's middle. Swags hung end to
 * end run the colours on unbroken, since each carries a whole number of
 * rounds of the channels.
 */
function stringLights(span: number): OfficeObject {
  const n = Math.max(1, Math.round(span / BULB_GAP / CHANNELS)) * CHANNELS;
  const wireZ = (x: number): number => WIRE.top - WIRE.sag * (1 - ((2 * x) / span) ** 2);
  const bulbs: Bulb[] = Array.from({ length: n }, (_, i) => {
    const x = -span / 2 + ((i + 0.5) * span) / n;
    return {
      at: [x, WIRE.y + 0.01, wireZ(x) - 0.09],
      color: BULB_COLOURS[i % CHANNELS],
      r: BULB_R,
      channel: i % CHANNELS,
    };
  });
  const bounds = box3(
    [-span / 2 - 0.06, 0, WIRE.top - WIRE.sag - 0.22],
    [span / 2 + 0.06, 0.2, WIRE.top + 0.08]
  );
  return {
    name: 'String lights',
    blurb: 'Fairy lights swagged along the wall, flashing through their programme.',
    bounds,
    footprint: bounds,

    // Too slight, and too high on the wall, to throw a shadow worth drawing.
    shadow() {},

    draw(k) {
      const wire: V3[] = Array.from({ length: 17 }, (_, i) => {
        const x = -span / 2 + (i / 16) * span;
        return [x, WIRE.y, wireZ(x)];
      });
      k.line(wire, 1.3, false, WIRE_GREEN);
      for (const end of [-span / 2, span / 2]) {
        k.dot([end, WIRE.y, WIRE.top], 1.7, MAT.brass.d, INK.hair);
      }
      for (const bulb of bulbs) {
        const [x, y, z] = bulb.at;
        // Its socket, down off the wire.
        k.line(
          [
            [x, y, wireZ(x)],
            [x, y, z + BULB_R * 0.6],
          ],
          2.4,
          false,
          WIRE_GREEN
        );
        k.ball(bulb.at, bulb.r, unlit(bulb.color), INK.detail);
      }
    },

    lights: () => bulbs,
  };
}

/** A swag as long as a window segment, which is how the walls are divided. */
export const lightString = stringLights(3);
/** A short swag, for the stretch of wall a run of whole ones leaves over. */
export const lightStringShort = stringLights(2.2);

// ---- wreaths ---------------------------------------------------------------

/** A wreath's ring: its radius to the middle of the greenery, and how thick that is. */
export const WREATH = { r: 0.27, thick: 0.19 } as const;

/**
 * A pine wreath in an upright plane, with red berries and a bow at its foot.
 * `at(u, v, out)` is the point `u` across and `v` up from the wreath's
 * middle, `out` proud of whatever it hangs on, so the same wreath hangs in a
 * window and on a swinging door.
 */
export function drawWreath(k: Iso, at: (u: number, v: number, out?: number) => V3): void {
  const { r, thick } = WREATH;
  const ctx = k.ctx;
  const ring = Array.from({ length: 28 }, (_, i): V2 => {
    const a = (i / 28) * TAU;
    return k.P(at(Math.cos(a) * r, Math.sin(a) * r, 0.02));
  });
  const stroke = (width: number, color: string): void => {
    ctx.save();
    ctx.beginPath();
    ring.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.restore();
  };
  // The ring: its outline, then the greenery inside it.
  stroke(thick * k.unit + 2 * INK.panel * k.inkWeight * k.lineScale, k.inkColor);
  stroke(thick * k.unit, FESTIVE.pine.d);
  // Tufts of needles round it, lighter toward the light.
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU + 0.2;
    const wobble = i % 2 === 0 ? 0.035 : -0.03;
    const mat = i % 3 === 0 ? FESTIVE.pine : { ...FESTIVE.pine, d: FESTIVE.pine.m };
    k.ball(at(Math.cos(a) * (r + wobble), Math.sin(a) * (r + wobble), 0.03), 0.062, mat, 0);
  }
  // Berries, in twos and threes.
  for (const a of [0.5, 0.72, 1.9, 2.75, 2.95, 4.15, 5.55]) {
    k.ball(at(Math.cos(a) * r, Math.sin(a) * r, 0.05), 0.03, FESTIVE.red, INK.hair);
  }
  // The bow at its foot: two loops, two tails, and the knot.
  const bowV = -r - 0.01;
  for (const side of [-1, 1]) {
    k.shape(
      [
        at(0, bowV, 0.06),
        at(side * 0.07, bowV - 0.2, 0.06),
        at(side * 0.15, bowV - 0.16, 0.06),
        at(side * 0.03, bowV, 0.06),
      ],
      FESTIVE.red.d,
      INK.detail
    );
  }
  for (const side of [-1, 1]) {
    k.shape(
      ellipse(side * 0.1, bowV + 0.005, 0.085, 0.058, 12).map(([u, v]) => at(u, v, 0.07)),
      FESTIVE.red.m,
      INK.detail
    );
  }
  k.ball(at(0, bowV, 0.08), 0.04, FESTIVE.red, INK.detail);
}

/** How far up a window its wreath hangs, to its middle: at the avatar's eye. */
const WREATH_Z = 1.42;
/** How far off the wall: just clear of the window's frame and its blind. */
const WREATH_Y = 0.28;

export const wreath: OfficeObject = {
  name: 'Wreath',
  blurb: 'A pine wreath with a red bow, hung in a window on a ribbon.',
  bounds: box3([-0.5, 0.2, WREATH_Z - 0.62], [0.5, 0.42, WINDOW.transom + 0.08]),
  footprint: box3([-0.4, 0.2, WREATH_Z - 0.5], [0.4, 0.4, WINDOW.transom]),

  shadow() {},

  draw(k) {
    // The ribbon it hangs by, down from the transom bar.
    const top = WINDOW.transom;
    const strap: V3[] = [
      [-0.035, WREATH_Y, top],
      [0.035, WREATH_Y, top],
      [0.035, WREATH_Y, WREATH_Z + WREATH.r],
      [-0.035, WREATH_Y, WREATH_Z + WREATH.r],
    ];
    k.shape(strap, FESTIVE.red.m, INK.hair);
    drawWreath(k, (u, v, out = 0) => [u, WREATH_Y + out, WREATH_Z + v]);
  },
};

// ---- the tree --------------------------------------------------------------

interface Tier {
  z0: number;
  z1: number;
  /** Its radius at the skirt, and where it tucks in under the next tier up. */
  r0: number;
  r1: number;
}

/** The tree's tiers of boughs, the lowest first: chubby cones, each overlapping the last. */
const TIERS: readonly Tier[] = [
  { z0: 0.3, z1: 1.02, r0: 0.56, r1: 0.25 },
  { z0: 0.8, z1: 1.46, r0: 0.45, r1: 0.17 },
  { z0: 1.26, z1: 1.84, r0: 0.33, r1: 0.09 },
  { z0: 1.68, z1: 2.1, r0: 0.21, r1: 0.0 },
];
const STAR = { z: 2.2, r: 0.15 } as const;
/** How tall the tree stands, star and all, and how wide its lowest boughs reach. */
export const TREE = { height: STAR.z + STAR.r, radius: TIERS[0].r0 } as const;
const POT = { r: 0.2, h: 0.26 } as const;
const BAUBLE_R = 0.055;
const TREE_BULB_R = 0.038;

/** A point on a tier's surface: `a` round it, `t` of the way up it, `out` proud of it. */
function onTier(tier: Tier, a: number, t: number, out = 0): V3 {
  const r = tier.r0 + (tier.r1 - tier.r0) * t + out;
  return [Math.cos(a) * r, Math.sin(a) * r, tier.z0 + (tier.z1 - tier.z0) * t];
}

/** Which way a tier's surface faces at `a` round it. */
function tierNormal(tier: Tier, a: number): V3 {
  const rise = tier.z1 - tier.z0;
  const run = tier.r0 - tier.r1;
  const len = Math.hypot(rise, run);
  return [(Math.cos(a) * rise) / len, (Math.sin(a) * rise) / len, run / len];
}

/** One trimming hung on the tree: which tier, where on it. */
interface Hung {
  tier: number;
  a: number;
  t: number;
}

/** A fixed scatter of trimmings: the same tree every time. */
function scatter(seed: number, perTier: readonly number[], lo: number, hi: number): Hung[] {
  let s = seed;
  const next = (): number => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return s / 4294967296;
  };
  const out: Hung[] = [];
  perTier.forEach((count, tier) => {
    const start = next() * TAU;
    for (let i = 0; i < count; i++) {
      out.push({
        tier,
        a: start + ((i + next() * 0.5) / count) * TAU,
        t: lo + (hi - lo) * next(),
      });
    }
  });
  return out;
}

const BAUBLES = scatter(0x7ee, [9, 7, 5, 2], 0.14, 0.62);
const TREE_BULBS = scatter(0x1ce, [12, 10, 7, 4], 0.08, 0.7);
const BAUBLE_MATS: readonly Mat[] = [FESTIVE.red, FESTIVE.gold, FESTIVE.blue, FESTIVE.snow];

/** A present: where it stands by the tree, its size, its paper and its ribbon. */
interface Present {
  x: number;
  y: number;
  w: number;
  d: number;
  h: number;
  paper: Mat;
  ribbon: Mat;
}

/**
 * The presents, set to either side of the tree and before it as the home
 * view sees it. Each is a box the avatar could carry: no wider than its
 * arms' reach, and none too tall to see over.
 */
export const PRESENTS: readonly Present[] = [
  { x: -0.5, y: 0.12, w: 0.34, d: 0.34, h: 0.3, paper: FESTIVE.red, ribbon: FESTIVE.gold },
  { x: 0.47, y: 0.2, w: 0.3, d: 0.26, h: 0.22, paper: FESTIVE.pine, ribbon: FESTIVE.red },
  { x: -0.14, y: 0.43, w: 0.22, d: 0.22, h: 0.18, paper: FESTIVE.gold, ribbon: FESTIVE.red },
  { x: 0.16, y: 0.42, w: 0.24, d: 0.2, h: 0.26, paper: FESTIVE.blue, ribbon: FESTIVE.snow },
];

function drawPresent(k: Iso, p: Present): void {
  const lo: V3 = [p.x - p.w / 2, p.y - p.d / 2, 0];
  const hi: V3 = [p.x + p.w / 2, p.y + p.d / 2, p.h];
  const band = 0.035;
  /** A strip of ribbon across a face, lit as the face is. */
  const strip = (n: V3, quad: V3[]): void => {
    k.lit(quad, n, p.ribbon);
    k.line(quad, INK.hair, true);
  };
  k.box(lo, hi, p.paper, {
    ink: INK.panel,
    decorate: {
      '+z': () => {
        strip(
          [0, 0, 1],
          [
            [p.x - band, lo[1], p.h],
            [p.x + band, lo[1], p.h],
            [p.x + band, hi[1], p.h],
            [p.x - band, hi[1], p.h],
          ]
        );
        strip(
          [0, 0, 1],
          [
            [lo[0], p.y - band, p.h],
            [hi[0], p.y - band, p.h],
            [hi[0], p.y + band, p.h],
            [lo[0], p.y + band, p.h],
          ]
        );
      },
      '+x': () => upright(hi[0], 'x', 1),
      '-x': () => upright(lo[0], 'x', -1),
      '+y': () => upright(hi[1], 'y', 1),
      '-y': () => upright(lo[1], 'y', -1),
    },
  });
  function upright(at: number, axis: 'x' | 'y', sign: 1 | -1): void {
    const quad: V3[] =
      axis === 'x'
        ? [
            [at, p.y - band, 0],
            [at, p.y + band, 0],
            [at, p.y + band, p.h],
            [at, p.y - band, p.h],
          ]
        : [
            [p.x - band, at, 0],
            [p.x + band, at, 0],
            [p.x + band, at, p.h],
            [p.x - band, at, p.h],
          ];
    strip(axis === 'x' ? [sign, 0, 0] : [0, sign, 0], quad);
  }
  // The bow on top: two loops and a knot.
  for (const side of [-1, 1]) {
    k.ball([p.x + side * 0.05, p.y, p.h + 0.03], 0.042, p.ribbon, INK.hair);
  }
  k.ball([p.x, p.y, p.h + 0.035], 0.028, p.ribbon, INK.hair);
}

/** One tier of boughs: a cone's side, shaded round its turn, with a few darker folds. */
function drawTier(k: Iso, tier: Tier): void {
  const n = 22;
  const foot: V3[] = [];
  const head: V3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    // The skirt is scalloped: every other bough hangs a little lower and further out.
    const dip = i % 2 === 0 ? 0.035 : 0;
    const p = onTier(tier, a, 0, dip * 0.6);
    foot.push([p[0], p[1], p[2] - dip]);
    head.push(onTier(tier, a, 1));
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const normal = tierNormal(tier, ((i + 0.5) / n) * TAU);
    if (k.facing(normal)) {
      k.lit([foot[i], foot[j], head[j], head[i]], normal, FESTIVE.pine, true);
    }
  }
  // Folds between the boughs, where the side is turned to the viewer.
  for (let i = 0; i < n; i += 2) {
    const a = ((i + 1) / n) * TAU;
    if (k.facing(tierNormal(tier, a))) {
      k.line(
        [onTier(tier, a, 0.02, 0.002), onTier(tier, a, 0.4, 0.002)],
        INK.hair,
        false,
        FESTIVE.pine.d
      );
    }
  }
  k.silhouette([...foot, ...head], INK.panel);
}

/** A five-pointed star, face on to the viewer, wherever they stand. */
function drawStar(k: Iso): void {
  const [cx, cy] = k.P([0, 0, STAR.z]);
  const R = STAR.r * k.unit;
  const pts: V2[] = Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i / 10) * TAU;
    const r = i % 2 === 0 ? R : R * 0.46;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  });
  k.fillScreen(pts, FESTIVE.gold.m);
  // Its lit half: every point's upper-right facet.
  k.fillScreen([pts[0], pts[1], [cx, cy]], FESTIVE.gold.l);
  k.fillScreen([pts[2], pts[3], [cx, cy]], FESTIVE.gold.l);
  k.fillScreen([pts[8], pts[9], [cx, cy]], FESTIVE.gold.l);
  k.inkScreen(pts, INK.panel);
}

export const christmasTree: OfficeObject = {
  name: 'Christmas tree',
  blurb: 'A potted fir with a star, baubles, fairy lights, and presents round its foot.',
  bounds: box3([-0.78, -0.78, 0], [0.78, 0.78, TREE.height + 0.06]),
  // Its trunk and the boughs' core: whoever stands beside it is sorted against this.
  footprint: box3([-0.3, -0.3, 0], [0.3, 0.3, TREE.height]),

  shadow(k) {
    const ring = (r: number, z: number): V3[] => lift(plane.z(z), ellipse(0, 0, r, r, 14));
    k.castShadow([...ring(TREE.radius, TIERS[0].z0), ...ring(0.02, TIERS[3].z1)], 0, 0.8);
    k.castShadow([...ring(POT.r, 0), ...ring(POT.r, POT.h)]);
    for (const p of PRESENTS) {
      k.castShadow(
        Iso.corners([p.x - p.w / 2, p.y - p.d / 2, 0], [p.x + p.w / 2, p.y + p.d / 2, p.h])
      );
    }
  },

  draw(k) {
    // What stands on the floor, back to front: the pot and the presents.
    k.sorted((add) => {
      add(box3([-POT.r, -POT.r, 0], [POT.r, POT.r, TIERS[0].z0 + 0.1]), () => {
        k.prism(ellipse(0, 0, POT.r * 0.86, POT.r * 0.86, 20), 'z', 0, POT.h - 0.06, FESTIVE.red, {
          ink: INK.panel,
        });
        k.prism(ellipse(0, 0, POT.r, POT.r, 20), 'z', POT.h - 0.06, POT.h, FESTIVE.snow, {
          ink: INK.panel,
          cap: { l: '#4a3222', m: '#4a3222', d: '#4a3222' },
          rim: false,
        });
        k.rod([0, 0, POT.h - 0.02], [0, 0, TIERS[0].z0 + 0.1], 0.06, MAT.walnut);
      });
      for (const p of PRESENTS) {
        add(box3([p.x - p.w / 2, p.y - p.d / 2, 0], [p.x + p.w / 2, p.y + p.d / 2, p.h]), () =>
          drawPresent(k, p)
        );
      }
    });
    // The boughs, tier over tier, each with its trimmings on the side we see.
    TIERS.forEach((tier, index) => {
      drawTier(k, tier);
      // A gold garland looped round it, dipping between its boughs.
      const loop: V3[] = [];
      const flush = (): void => {
        if (loop.length > 1) {
          k.line(loop, 3.2, false, FESTIVE.gold.d);
          k.line(loop, 1.8, false, FESTIVE.gold.l);
        }
        loop.length = 0;
      };
      if (tier.r1 > 0) {
        for (let i = 0; i <= 48; i++) {
          const a = (i / 48) * TAU;
          if (!k.facing(tierNormal(tier, a))) {
            flush();
            continue;
          }
          loop.push(onTier(tier, a, 0.3 + 0.07 * Math.cos(a * 5 + index), 0.012));
        }
        flush();
      }
      const seen = <T extends Hung>(hung: readonly T[]): T[] =>
        hung
          .filter((h) => h.tier === index && k.facing(tierNormal(tier, h.a)))
          .sort((p, q) => k.depth(onTier(tier, p.a, p.t)) - k.depth(onTier(tier, q.a, q.t)));
      for (const bulb of seen(TREE_BULBS)) {
        const i = TREE_BULBS.indexOf(bulb);
        k.ball(
          onTier(tier, bulb.a, bulb.t, 0.02),
          TREE_BULB_R,
          unlit(BULB_COLOURS[i % CHANNELS]),
          INK.hair
        );
      }
      for (const bauble of seen(BAUBLES)) {
        const at = onTier(tier, bauble.a, bauble.t, 0.035);
        const mat = BAUBLE_MATS[BAUBLES.indexOf(bauble) % BAUBLE_MATS.length];
        k.ball(at, BAUBLE_R, mat, INK.detail);
        // Its cap, where it hangs from the bough.
        k.dot([at[0], at[1], at[2] + BAUBLE_R], 1.1, FESTIVE.gold.d);
      }
    });
    drawStar(k);
  },

  lights(k) {
    const bulbs: Bulb[] = [];
    TREE_BULBS.forEach((bulb, i) => {
      const tier = TIERS[bulb.tier];
      if (k.facing(tierNormal(tier, bulb.a))) {
        bulbs.push({
          at: onTier(tier, bulb.a, bulb.t, 0.02),
          color: BULB_COLOURS[i % CHANNELS],
          r: TREE_BULB_R,
          channel: i % CHANNELS,
        });
      }
    });
    // The star glows on its own, steadily.
    bulbs.push({ at: [0, 0, STAR.z], color: '#ffe9a0', r: STAR.r * 0.5, channel: -1 });
    return bulbs;
  },
};
