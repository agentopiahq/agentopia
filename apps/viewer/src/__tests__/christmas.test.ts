import { GRID, OBSTACLES, PLANTS } from '@agentopia/core';

import { Iso } from '../kit/iso';
import { CHANNELS } from '../lights';
import { OBJECTS } from '../objects';
import { worldBox } from '../objects/bake';
import { PRESENTS, TREE, WREATH, christmasTree } from '../objects/christmas';
import { AVATAR } from '../objects/scale';
import { Bulb, OfficeObject } from '../objects/types';
import { USAGE_BOARD } from '../objects/usageBoard';
import {
  MOUNTED_PIECES,
  ROOM_PIECES,
  RoomPiece,
  THEME_PIECES,
  TREE_SPOT,
  WALL_X,
  WALL_Y,
  dressing,
} from '../room';

const pen = (): Iso => new Iso({} as CanvasRenderingContext2D, { unit: 32 });
const boxOf = (piece: RoomPiece, which: 'bounds' | 'footprint' = 'footprint') => {
  const k = pen();
  k.place(piece.place.at, piece.place.facing);
  return worldBox(k, OBJECTS[piece.name][which]);
};
const christmas = THEME_PIECES.christmas;
/** An object's fairy lights as the home view sees them. */
const bulbsOf = (name: keyof typeof OBJECTS, k = pen()): Bulb[] => {
  const obj: OfficeObject = OBJECTS[name];
  return obj.lights?.(k) ?? [];
};

describe('the plain office', () => {
  it('has no dressing at all', () => {
    expect(dressing('none')).toEqual({ standing: [], mounted: [], replaces: [] });
  });
});

describe('the Christmas dressing', () => {
  it('stands the tree where a plant stood, which steps aside for it', () => {
    expect(PLANTS).toContainEqual(TREE_SPOT);
    expect(christmas.replaces).toHaveLength(1);
    expect(christmas.replaces[0].name).toBe('plant');
    expect(ROOM_PIECES).toContain(christmas.replaces[0]);
    const [tree] = christmas.standing;
    expect(tree.name).toBe('christmasTree');
    expect(tree.place.at.slice(0, 2)).toEqual([TREE_SPOT.x, TREE_SPOT.y]);
  });

  it('sorts the tree by floor core already walks nobody through', () => {
    const [lo, hi] = boxOf(christmas.standing[0]);
    const mid = { x: (lo[0] + hi[0]) / 2, y: (lo[1] + hi[1]) / 2 };
    expect(
      OBSTACLES.some((r) => mid.x >= r.x0 && mid.x <= r.x1 && mid.y >= r.y0 && mid.y <= r.y1)
    ).toBe(true);
  });

  it('keeps the tree, presents and all, inside the walls', () => {
    const at = christmas.standing[0].place.at;
    for (const p of PRESENTS) {
      expect(at[0] + p.x - p.w / 2).toBeGreaterThan(WALL_X);
      expect(at[0] + p.x + p.w / 2).toBeLessThan(GRID.width - 0.3);
      expect(at[1] + p.y - p.d / 2).toBeGreaterThan(WALL_Y);
      expect(at[1] + p.y + p.d / 2).toBeLessThan(GRID.height - 0.3);
      // And inside what the tree's canvas is sized for.
      const [lo, hi] = christmasTree.bounds;
      expect(p.x - p.w / 2).toBeGreaterThan(lo[0]);
      expect(p.x + p.w / 2).toBeLessThan(hi[0]);
      expect(p.y + p.d / 2).toBeLessThan(hi[1]);
    }
  });

  it('hangs everything else on a wall, to turn away with it', () => {
    expect(christmas.mounted.length).toBeGreaterThan(0);
    for (const piece of christmas.mounted) {
      expect(piece.wall).toBeDefined();
    }
  });

  it('hangs a wreath in every window', () => {
    const windows = MOUNTED_PIECES.filter((piece) => piece.name.startsWith('window'));
    const wreaths = christmas.mounted.filter((piece) => piece.name === 'wreath');
    expect(wreaths.map((w) => w.place.at)).toEqual(windows.map((w) => w.place.at));
  });

  it('runs fairy lights along all four walls', () => {
    const strung = new Set(
      christmas.mounted.filter((piece) => piece.name.startsWith('lightString')).map((p) => p.wall)
    );
    expect([...strung].sort()).toEqual(['+x', '+y', '-x', '-y']);
  });

  it('stops the lights either side of the usage board, which is there to be read', () => {
    const board = MOUNTED_PIECES.find((piece) => piece.name === 'usageBoard') as RoomPiece;
    const x0 = board.place.at[0] + USAGE_BOARD.x0;
    const x1 = board.place.at[0] + USAGE_BOARD.x1;
    const lights = christmas.mounted.filter(
      (piece) => piece.name.startsWith('lightString') && piece.wall === board.wall
    );
    expect(lights.length).toBeGreaterThan(0);
    for (const piece of lights) {
      const [lo, hi] = boxOf(piece, 'bounds');
      expect(hi[0] <= x0 || lo[0] >= x1).toBe(true);
    }
  });

  it('keeps every swag of lights on its wall, between the corners', () => {
    for (const piece of christmas.mounted.filter((p) => p.name.startsWith('lightString'))) {
      const [lo, hi] = boxOf(piece, 'bounds');
      expect(lo[0]).toBeGreaterThanOrEqual(WALL_X - 0.06);
      expect(lo[1]).toBeGreaterThanOrEqual(WALL_Y - 0.06);
      expect(hi[0]).toBeLessThanOrEqual(GRID.width - 0.3 + 0.06);
      expect(hi[1]).toBeLessThanOrEqual(GRID.height - 0.3 + 0.06);
    }
  });
});

describe('fairy lights', () => {
  it.each(['lightString', 'lightStringShort'] as const)(
    'wires a %s in whole rounds of the channels, so swags hung end to end run on',
    (name) => {
      const bulbs = bulbsOf(name);
      expect(bulbs.length).toBeGreaterThan(0);
      expect(bulbs.length % CHANNELS).toBe(0);
      bulbs.forEach((bulb, i) => expect(bulb.channel).toBe(i % CHANNELS));
    }
  );

  it.each(['lightString', 'lightStringShort', 'christmasTree'] as const)(
    'hangs every bulb of a %s inside its drawing',
    (name) => {
      const [lo, hi] = OBJECTS[name].bounds;
      for (const bulb of bulbsOf(name)) {
        for (const axis of [0, 1, 2]) {
          expect(bulb.at[axis] - bulb.r).toBeGreaterThanOrEqual(lo[axis] - 1e-6);
          expect(bulb.at[axis] + bulb.r).toBeLessThanOrEqual(hi[axis] + 1e-6);
        }
      }
    }
  );

  it('lights only the side of the tree the viewer sees, and its star', () => {
    const from = (yaw: number): number =>
      bulbsOf('christmasTree', new Iso({} as CanvasRenderingContext2D, { unit: 32, yaw })).length;
    const all = 12 + 10 + 7 + 4;
    for (const yaw of [0, 1, 2.5, 4]) {
      expect(from(yaw)).toBeGreaterThan(all * 0.3);
      expect(from(yaw)).toBeLessThan(all * 0.8);
    }
    const star = bulbsOf('christmasTree').filter((bulb) => bulb.channel < 0);
    expect(star).toHaveLength(1);
  });
});

describe('the decorations at the avatar’s scale', () => {
  it('stands the tree a head taller than the avatar, no more', () => {
    expect(TREE.height).toBeGreaterThan(AVATAR.height * 1.1);
    expect(TREE.height).toBeLessThan(AVATAR.height * 1.4);
    // Hung on the wall it would still clear the cornice.
    expect(TREE.height).toBeLessThan(2.7);
  });

  it('wraps presents the avatar could carry: no wider than it, none above its hands', () => {
    for (const p of PRESENTS) {
      expect(Math.max(p.w, p.d)).toBeLessThanOrEqual(AVATAR.hips);
      expect(p.h).toBeLessThan(AVATAR.hand / 2);
    }
  });

  it('makes a wreath about as wide as the avatar’s head', () => {
    const across = WREATH.r * 2 + WREATH.thick;
    expect(across).toBeGreaterThan(AVATAR.width * 0.4);
    expect(across).toBeLessThan(AVATAR.width);
  });

  it('hangs the lights out of the avatar’s way, over its head', () => {
    for (const name of ['lightString', 'lightStringShort'] as const) {
      expect(OBJECTS[name].bounds[0][2]).toBeGreaterThan(AVATAR.height);
    }
  });
});
