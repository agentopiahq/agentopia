import { manualClock, seededRng } from '../clock';
import { Director, OFFICE_IDLE_LIFE, OfficeFrame } from '../director';
import { HUMAN_SPOTS } from '../human';
import { CAFE_SEATS, MEETING_SEATS, PAT_GAP, SOFA_SEATS, besidePet } from '../idle';
import { PET_CLIMB_MS, PET_JUMP_MS, PetView } from '../petLife';
import {
  BESIDE_REACH,
  CAT_PERCHES,
  CAT_TOWER_BASE,
  CAT_TOWER_SCRATCH,
  CAT_TOWER_TOY,
  DOG_BED_PERCH,
  PET_ACTIVITIES,
  PET_HOMES,
  PET_REACTIONS,
  PetKind,
  TOWER_PERCHES,
  besideAvatar,
  bowlSpot,
  petSpots,
} from '../pets';
import { isWalkable, route } from '../route';
import { CAT_TOWER, DOG_BED, OBSTACLES, PET_BOWLS, Point, STATIONS } from '../stations';

function office(seed = 7, pets: readonly PetKind[] = OFFICE_IDLE_LIFE.pets) {
  const clock = manualClock(1000);
  const director = new Director({ clock, rng: seededRng(seed), idleLife: { residents: 4, pets } });
  return { clock, director };
}

function run(
  director: Director,
  clock: ReturnType<typeof manualClock>,
  ms: number,
  onFrame: (frame: OfficeFrame) => void = () => undefined,
  tick = 100
): void {
  director.frame();
  for (let t = 0; t < ms; t += tick) {
    clock.advance(tick);
    onFrame(director.frame());
  }
}

const inObstacle = (p: Point): boolean =>
  OBSTACLES.some((r) => p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1);

describe('the pet activity list', () => {
  it.each(petSpots())('leaves %s clear to stand at', (_name, spot) => {
    expect(isWalkable(spot)).toBe(true);
  });

  it.each(petSpots())('can reach %s from the door', (_name, spot) => {
    const path = route(STATIONS.door.spot, spot);
    expect(path.length).toBeGreaterThan(0);
    expect(path[path.length - 1]).toEqual(spot);
  });

  it.each(CAT_PERCHES.map((p): [string, (typeof CAT_PERCHES)[number]] => [p.id, p]))(
    'puts the %s perch on top of something, a jump from clear floor',
    (_name, perch) => {
      expect(inObstacle(perch.at)).toBe(true);
      expect(perch.z).toBeGreaterThan(0.5);
      expect(Math.hypot(perch.base.x - perch.at.x, perch.base.y - perch.at.y)).toBeLessThan(1.4);
    }
  );

  it('puts the dog bed perch on the bed', () => {
    expect(Math.hypot(DOG_BED_PERCH.at.x - DOG_BED.x, DOG_BED_PERCH.at.y - DOG_BED.y)).toBeLessThan(
      DOG_BED.r
    );
    expect(isWalkable(DOG_BED_PERCH.base)).toBe(true);
  });

  describe('the cat tower', () => {
    const levels = [TOWER_PERCHES.den, TOWER_PERCHES.ledge, TOWER_PERCHES.bed];
    const onTower = (p: Point): boolean =>
      Math.abs(p.x - CAT_TOWER.x) <= CAT_TOWER.half.w &&
      Math.abs(p.y - CAT_TOWER.y) <= CAT_TOWER.half.d;

    it.each(levels.map((p): [string, (typeof levels)[number]] => [p.id, p]))(
      'puts the %s on the tower, climbed from clear floor',
      (_name, perch) => {
        expect(onTower(perch.at)).toBe(true);
        expect(inObstacle(perch.at)).toBe(true);
        expect(perch.tower).toBe('cat tower');
        expect(isWalkable(perch.base)).toBe(true);
      }
    );

    it('climbs a level at a time, none much more than a cat high above the last', () => {
      const zs = [0, ...levels.map((p) => p.z)];
      for (let i = 1; i < zs.length; i++) {
        expect(zs[i]).toBeGreaterThan(zs[i - 1]);
        expect(zs[i] - zs[i - 1]).toBeLessThan(0.67);
      }
    });

    it('stands no level over another, so the cat on one is never under the next', () => {
      const plan = Object.values(CAT_TOWER.levels);
      for (let i = 0; i < plan.length; i++) {
        for (let j = i + 1; j < plan.length; j++) {
          const a = plan[i];
          const b = plan[j];
          const apart = a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0;
          expect(apart).toBe(true);
        }
      }
    });

    it('scratches the post from right in front of it, and bats the toy from the den', () => {
      const { spot, post } = CAT_TOWER_SCRATCH;
      expect(isWalkable(spot)).toBe(true);
      expect(Math.hypot(spot.x - post.x, spot.y - post.y)).toBeLessThan(0.55);
      const den = TOWER_PERCHES.den.at;
      expect(Math.hypot(CAT_TOWER_TOY.x - den.x, CAT_TOWER_TOY.y - den.y)).toBeLessThan(0.5);
      expect(CAT_TOWER.toy.z).toBeGreaterThan(TOWER_PERCHES.den.z);
    });

    it('is for the cat only', () => {
      const tower = ['cat-tower', 'scratch', 'tower-toy'];
      for (const a of PET_ACTIVITIES.filter((x) => tower.includes(x.id))) {
        expect(a.kinds).toEqual(['cat']);
      }
      expect(CAT_TOWER_BASE.x).toBe(CAT_TOWER_SCRATCH.spot.x);
    });
  });

  it.each(['cat', 'dog'] as const)('gives the %s a bowl of each, within reach', (kind) => {
    for (const bowl of ['food', 'water'] as const) {
      const spot = bowlSpot(kind, bowl);
      const at = PET_BOWLS[kind][bowl];
      expect(Math.hypot(spot.x - at.x, spot.y - at.y)).toBeLessThan(0.7);
      expect(isWalkable(spot)).toBe(true);
    }
  });

  it.each(['cat', 'dog'] as const)('has the %s eat, drink, nap and play', (kind) => {
    const ids = PET_ACTIVITIES.filter((a) => a.kinds.includes(kind)).map((a) => a.id);
    expect(ids).toEqual(expect.arrayContaining(['eat', 'drink', 'sun-nap', 'play', 'visit']));
  });

  // Someone sunk in a sofa or a chair has no clear floor right beside them;
  // a pet then sits as near as the furniture lets it, not where it happens to
  // be, across the room. (A seat come in to along a wall is shut in tighter.)
  it.each(
    [...SOFA_SEATS, ...CAFE_SEATS.flat(), ...MEETING_SEATS]
      .filter((s) => s.via === undefined)
      .map((s): [string, Point] => [`${s.spot.x.toFixed(2)}, ${s.spot.y.toFixed(2)}`, s.spot])
  )('finds clear floor near whoever sits at (%s)', (_name, seat) => {
    for (const from of [STATIONS.door.spot, { x: 11, y: 11 }, { x: 20, y: 20 }]) {
      const spot = besideAvatar(seat, from);
      expect(isWalkable(spot)).toBe(true);
      expect(Math.hypot(spot.x - seat.x, spot.y - seat.y)).toBeLessThanOrEqual(BESIDE_REACH + 1e-9);
    }
  });

  it('starts each pet somewhere it can stand', () => {
    for (const home of Object.values(PET_HOMES)) {
      expect(isWalkable(home)).toBe(true);
    }
  });
});

/** What one pet does in one frame, and how far it is from the nearest avatar. */
interface PetStep {
  view: PetView;
  nearest: number;
}

/**
 * Half an hour of a seeded office, kept as each pet's frames. Every check
 * below reads the same few runs instead of playing its own: a run is most of
 * what these tests cost.
 */
const SEEDS = [3, 7, 19] as const;
const RUN_MS = 30 * 60_000;
const runs = new Map<number, Map<string, PetStep[]>>();
function petRun(seed: number): Map<string, PetStep[]> {
  let steps = runs.get(seed);
  if (!steps) {
    const { clock, director } = office(seed);
    const out = new Map<string, PetStep[]>();
    run(director, clock, RUN_MS, (f) => {
      for (const view of f.pets) {
        const nearest = Math.min(
          ...f.actors.map((a) => Math.hypot(a.pos.x - view.pos.x, a.pos.y - view.pos.y))
        );
        out.set(view.id, [...(out.get(view.id) ?? []), { view, nearest }]);
      }
    });
    runs.set(seed, out);
    steps = out;
  }
  return steps;
}
const allSteps = (): PetStep[] => SEEDS.flatMap((seed) => [...petRun(seed).values()].flat());
const petOf = (seed: number, kind: PetKind): PetView[] =>
  [...petRun(seed).values()]
    .flat()
    .filter((s) => s.view.kind === kind)
    .map((s) => s.view);

describe('the pets in the office', () => {
  it('has a cat and a dog on the floor from the first frame', () => {
    const { director } = office();
    const frame = director.frame();
    expect(frame.pets.map((p) => p.kind).sort()).toEqual(['cat', 'dog']);
  });

  it('keeps pets out of an office without them', () => {
    const clock = manualClock(1000);
    const director = new Director({ clock, rng: seededRng(7), idleLife: { residents: 4 } });
    expect(director.frame().pets).toEqual([]);
  });

  it('plays the same pets from the same seed', () => {
    const trace = (): string[] => {
      const { clock, director } = office(11);
      const out: string[] = [];
      run(director, clock, 60_000, (f) => {
        for (const p of f.pets) {
          out.push(`${p.id} ${p.pos.x.toFixed(3)} ${p.pos.y.toFixed(3)} ${p.act}`);
        }
      });
      return out;
    };
    expect(trace()).toEqual(trace());
  });

  it.each(SEEDS)(
    'has each pet move through many activities, never the same twice running (seed %d)',
    (seed) => {
      for (const steps of petRun(seed).values()) {
        const list: string[] = [];
        for (const { view } of steps) {
          if (view.activity && list[list.length - 1] !== view.activity) {
            list.push(view.activity);
          }
        }
        expect(new Set(list).size).toBeGreaterThanOrEqual(5);
      }
    }
  );

  it('sends the pets to their own bowls to eat and drink', () => {
    const at = new Map<string, Point[]>();
    for (const { view: p } of allSteps()) {
      if (p.act === 'eat' || p.act === 'drink') {
        at.set(`${p.kind} ${p.act}`, [...(at.get(`${p.kind} ${p.act}`) ?? []), p.pos]);
      }
    }
    for (const kind of ['cat', 'dog'] as const) {
      for (const [act, bowl] of [
        ['eat', 'food'],
        ['drink', 'water'],
      ] as const) {
        const spots = at.get(`${kind} ${act}`) ?? [];
        expect(spots.length).toBeGreaterThan(0);
        const want = bowlSpot(kind, bowl);
        for (const p of spots) {
          expect(Math.hypot(p.x - want.x, p.y - want.y)).toBeLessThan(0.05);
        }
      }
    }
  });

  it.each(SEEDS)('has the cat jump up onto somewhere high, and back down (seed %d)', (seed) => {
    let up = 0;
    let downAfterUp = false;
    for (const cat of petOf(seed, 'cat')) {
      if (cat.z > 0.7 && cat.act !== 'jump') {
        up += 1;
      }
      if (up > 0 && cat.z === 0 && cat.act !== 'jump') {
        downAfterUp = true;
      }
    }
    expect(up).toBeGreaterThan(0);
    expect(downAfterUp).toBe(true);
  });

  it.each(SEEDS)(
    'only leaves the floor by jumping, and never stands inside the furniture (seed %d)',
    (seed) => {
      const wrong: string[] = [];
      for (const steps of petRun(seed).values()) {
        let before: PetView | undefined;
        for (const { view: p } of steps) {
          const airborne = (v: PetView): boolean => v.act === 'jump' || v.act === 'climb';
          if (before && before.z !== p.z && !airborne(p) && !airborne(before)) {
            wrong.push(`${p.id} rose from ${before.z} to ${p.z} without a jump`);
          }
          if (p.z === 0 && !airborne(p) && inObstacle(p.pos)) {
            wrong.push(`${p.id} at (${p.pos.x.toFixed(2)}, ${p.pos.y.toFixed(2)}) ${p.act}`);
          }
          before = p;
        }
      }
      expect(wrong.slice(0, 5)).toEqual([]);
    }
  );

  it('keeps the dog beside whoever it follows', () => {
    const gaps = allSteps()
      .filter(
        ({ view: dog }) =>
          dog.kind === 'dog' &&
          !dog.game &&
          (dog.act === 'beg' || (dog.activity === 'follow' && dog.act === 'sit'))
      )
      .map((s) => s.nearest);
    expect(gaps.length).toBeGreaterThan(0);
    const close = gaps.filter((g) => g < 1.6).length;
    expect(close / gaps.length).toBeGreaterThan(0.8);
  });

  it('has the cat climb the tower to its bed, scratch the post and bat the toy', () => {
    const cats = SEEDS.flatMap((seed) => petOf(seed, 'cat'));
    const bed = TOWER_PERCHES.bed;
    expect(cats.some((c) => c.act === 'climb')).toBe(true);
    expect(cats.some((c) => c.act === 'nap' && c.z === bed.z && c.pos.x === bed.at.x)).toBe(true);
    expect(cats.some((c) => c.act === 'scratch')).toBe(true);
    expect(cats.some((c) => c.act === 'bat' && c.z === TOWER_PERCHES.den.z)).toBe(true);
    for (const c of cats.filter((v) => v.act === 'scratch')) {
      const { spot } = CAT_TOWER_SCRATCH;
      expect(Math.hypot(c.pos.x - spot.x, c.pos.y - spot.y)).toBeLessThan(0.05);
    }
  });

  it('moves between the tower levels without coming down to the floor', () => {
    let checked = 0;
    for (const seed of SEEDS) {
      const cats = petOf(seed, 'cat');
      for (let i = 1; i < cats.length; i++) {
        const [a, b] = [cats[i - 1], cats[i]];
        // Leaving a level above the den, it lands on the one below, not the floor.
        const upTower = [TOWER_PERCHES.ledge, TOWER_PERCHES.bed].some(
          (p) => p.z === a.z && p.at.x === a.pos.x && p.at.y === a.pos.y
        );
        if (upTower && a.act !== 'jump' && a.act !== 'climb' && b.act === 'jump') {
          const landed = cats.slice(i).find((v) => v.act !== 'jump');
          expect(landed?.z).toBeGreaterThan(0);
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('never takes the dog up the tower', () => {
    const dogs = SEEDS.flatMap((seed) => petOf(seed, 'dog'));
    expect(dogs.some((d) => d.act === 'climb' || d.act === 'scratch' || d.act === 'bat')).toBe(
      false
    );
  });

  it('climbs in the time a climb takes', () => {
    const cats = petOf(3, 'cat');
    let run = 0;
    let longest = 0;
    for (const c of cats) {
      run = c.act === 'climb' ? run + 100 : 0;
      longest = Math.max(longest, run);
    }
    expect(longest).toBeGreaterThan(0);
    expect(longest).toBeLessThanOrEqual(PET_CLIMB_MS + 100);
  });

  it('jumps in the time a jump takes', () => {
    const { clock, director } = office(3);
    const spans: number[] = [];
    let since: number | null = null;
    run(
      director,
      clock,
      30 * 60_000,
      (f) => {
        const cat = f.pets.find((p) => p.kind === 'cat') as PetView;
        if (cat.act === 'jump' && since === null) {
          since = f.at;
        } else if (cat.act !== 'jump' && since !== null) {
          spans.push(f.at - since);
          since = null;
        }
      },
      20
    );
    expect(spans.length).toBeGreaterThan(0);
    for (const ms of spans) {
      expect(ms).toBeLessThanOrEqual(PET_JUMP_MS + 40);
    }
  });
});

describe('petting the pets', () => {
  const settled = (kind: PetKind) => {
    const { clock, director } = office(7);
    // Long enough to be somewhere on its rounds, not in the air.
    run(director, clock, 20_000);
    let pet = director.frame().pets.find((p) => p.kind === kind) as PetView;
    while (pet.act === 'jump' || pet.act === 'climb') {
      clock.advance(50);
      pet = director.frame().pets.find((p) => p.kind === kind) as PetView;
    }
    return { clock, director, pet };
  };

  it.each(['cat', 'dog'] as const)('has the %s react, mostly gladly', (kind) => {
    const { clock, director, pet } = settled(kind);
    const moods: string[] = [];
    for (let i = 0; i < 200; i++) {
      const reaction = director.pat(pet.id);
      if (reaction) {
        moods.push(reaction.mood);
        expect(reaction.kinds).toContain(kind);
        clock.advance(reaction.ms + 10);
        director.frame();
        director.frame();
      } else {
        clock.advance(100);
        director.frame();
      }
    }
    const happy = moods.filter((m) => m === 'happy').length;
    expect(moods.length).toBeGreaterThan(50);
    expect(happy / moods.length).toBeGreaterThan(0.6);
    expect(moods).toContain('grumpy');
    expect(moods).toContain('meh');
  });

  it('stops the pet where it is for the length of its reaction', () => {
    const { clock, director, pet } = settled('dog');
    const reaction = director.pat(pet.id);
    expect(reaction).not.toBeNull();
    const ms = reaction?.ms ?? 0;
    for (let t = 0; t < ms - 100; t += 100) {
      clock.advance(100);
      const now = director.frame().pets.find((p) => p.id === pet.id) as PetView;
      expect(now.act).toBe(reaction?.act);
      expect(now.mood).toBe(reaction?.mood);
      expect(now.pos).toEqual(pet.pos);
    }
    clock.advance(300);
    const after = director.frame().pets.find((p) => p.id === pet.id) as PetView;
    expect(after.mood).toBeUndefined();
    expect(PET_REACTIONS.map((r) => r.act)).not.toContain(after.act);
  });

  it('ignores a pat while the last one is still being reacted to', () => {
    const { director, pet } = settled('cat');
    expect(director.pat(pet.id)).not.toBeNull();
    expect(director.pat(pet.id)).toBeNull();
  });

  it('never reacts the same way twice running', () => {
    const { clock, director, pet } = settled('cat');
    let last: string | null = null;
    for (let i = 0; i < 40; i++) {
      const reaction = director.pat(pet.id);
      if (reaction) {
        expect(reaction.act).not.toBe(last);
        last = reaction.act;
        clock.advance(reaction.ms + 10);
      } else {
        clock.advance(100);
      }
      director.frame();
    }
  });

  it('has nothing to pet in an office without pets', () => {
    const clock = manualClock(1000);
    const director = new Director({ clock, rng: seededRng(7), idleLife: { residents: 4 } });
    director.frame();
    expect(director.pat('pet/cat')).toBeNull();
  });
});

describe('avatars with the pets', () => {
  interface Moment {
    frame: OfficeFrame;
    actor: OfficeFrame['actors'][number];
    pet: PetView;
  }

  /** Every frame an idle avatar spends beside a pet, patting it or playing with it. */
  function withPets(seed: number, ms = 20 * 60_000): Moment[] {
    const { clock, director } = office(seed);
    const out: Moment[] = [];
    run(director, clock, ms, (frame) => {
      for (const actor of frame.actors) {
        const act = actor.activity;
        if (!act?.faceTo || (act.act !== 'pat' && act.act !== 'play')) {
          continue;
        }
        const pet = frame.pets.find((p) => p.id === act.pet);
        if (pet) {
          out.push({ frame, actor, pet });
        }
      }
    });
    return out;
  }

  const moments = new Map(SEEDS.map((seed) => [seed, withPets(seed)]));

  it.each(SEEDS)('has idle avatars stop to pat a pet going by (seed %d)', (seed) => {
    const pats = (moments.get(seed) ?? []).filter(
      (m) => m.actor.activity?.act === 'pat' && m.actor.activity.id !== 'pet-play'
    );
    expect(new Set(pats.map((m) => m.actor.activity?.key)).size).toBeGreaterThan(2);
    for (const m of pats) {
      expect(dist(m.actor.pos, m.pet.pos)).toBeLessThan(0.9);
    }
    // And the pet takes it, as it does a click.
    expect(pats.some((m) => m.pet.mood !== undefined)).toBe(true);
  });

  it.each(SEEDS)('has idle avatars go over and play with a pet (seed %d)', (seed) => {
    const games = (moments.get(seed) ?? []).filter((m) => m.actor.activity?.act === 'play');
    expect(games.length).toBeGreaterThan(0);
    for (const m of games) {
      if (m.pet.kind === 'cat') {
        // Dashing about under the feather, never far.
        expect(dist(m.actor.pos, m.pet.pos)).toBeLessThan(1.6);
        expect(m.actor.activity?.prop).toBe('wand');
      }
    }
    const wand = games.filter((m) => m.pet.game?.kind === 'wand');
    const fetch = games.filter((m) => m.pet.game?.kind === 'fetch');
    expect(wand.length + fetch.length).toBe(games.length);
    expect(wand.some((m) => ['play', 'bat'].includes(m.pet.act))).toBe(wand.length > 0);
    // Pouncing at the feather, it is in front of them, the way they face: in
    // view, never behind their back.
    for (const m of wand.filter((g) => g.pet.act !== 'trot' && g.pet.mood === undefined)) {
      const to = m.actor.activity?.faceTo ?? m.pet.pos;
      const ahead = { x: to.x - m.actor.pos.x, y: to.y - m.actor.pos.y };
      const pet = { x: m.pet.pos.x - m.actor.pos.x, y: m.pet.pos.y - m.actor.pos.y };
      expect(ahead.x * pet.x + ahead.y * pet.y).toBeGreaterThan(0);
    }
  });

  it.each(SEEDS)('has the dog fetch a ball someone throws, and bring it back (seed %d)', (seed) => {
    const fetches = (moments.get(seed) ?? []).filter((m) => m.pet.game?.kind === 'fetch');
    if (fetches.length === 0) {
      return;
    }
    for (const m of fetches) {
      const game = m.pet.game;
      const act = m.actor.activity;
      expect(game?.with).toBe(m.actor.avatar ?? m.actor.id);
      expect(act?.fetch?.stage).toBe(game?.stage);
      // The ball in their hand only while it is ready to throw; in its mouth
      // on the way back.
      expect(act?.prop).toBe(game?.stage === 'ready' ? 'ball' : undefined);
      expect(game?.ball === 'hand').toBe(game?.stage === 'ready');
      expect(game?.ball === 'mouth').toBe(game?.stage === 'carry');
      if (typeof game?.ball === 'object') {
        expect(isWalkable(game.ball.pos)).toBe(true);
      }
    }
    // Thrown well out, and run after.
    const far = Math.max(
      ...fetches.map((m) =>
        typeof m.pet.game?.ball === 'object' ? dist(m.actor.pos, m.pet.game.ball.pos) : 0
      )
    );
    expect(far).toBeGreaterThan(1.8);
    const stages = new Set(fetches.map((m) => m.pet.game?.stage));
    expect([...stages].sort()).toEqual(['carry', 'drop', 'out', 'ready']);
  });

  it('has every game of fetch someone starts end with the ball back in their hand', () => {
    const { clock, director } = office(7);
    let last = new Map<string, string>();
    let ended = 0;
    run(director, clock, 20 * 60_000, (frame) => {
      const now = new Map<string, string>();
      for (const p of frame.pets) {
        if (p.game?.kind === 'fetch') {
          now.set(p.game.with, p.game.stage ?? '');
        }
      }
      for (const [who, stage] of last) {
        if (!now.has(who)) {
          // Only a beat calls them away mid-game; idle, the game ends in hand.
          expect(stage).toBe('ready');
          ended += 1;
        }
      }
      last = now;
    });
    expect(ended).toBeGreaterThan(0);
  });

  it('has a pet wait where it is while someone comes over to play', () => {
    const { clock, director } = office(7);
    let waited = 0;
    let last = new Map<string, PetView>();
    run(director, clock, 20 * 60_000, (frame) => {
      for (const a of frame.actors) {
        const act = a.activity;
        if (act?.id !== 'pet-play' || act.act !== 'pat' || a.state !== 'walking') {
          continue;
        }
        const pet = frame.pets.find((p) => p.id === act.pet);
        const before = last.get(act.pet ?? '');
        if (!pet || !before || before.act === 'jump' || pet.act === 'jump') {
          continue;
        }
        expect(pet.pos).toEqual(before.pos);
        expect(pet.act).toBe(pet.kind === 'dog' ? 'beg' : 'sit');
        waited += 1;
      }
      last = new Map(frame.pets.map((p) => [p.id, p]));
    });
    expect(waited).toBeGreaterThan(10);
  });

  it('never pats or plays in an office without pets', () => {
    const clock = manualClock(1000);
    const director = new Director({ clock, rng: seededRng(7), idleLife: { residents: 4 } });
    run(director, clock, 10 * 60_000, (frame) => {
      for (const a of frame.actors) {
        expect(['pat', 'play']).not.toContain(a.activity?.act);
      }
    });
  });

  it.each(
    petSpots()
      .filter(([name]) => name.startsWith('roam') || name.startsWith('sun'))
      .flatMap(([name, spot]) =>
        (['cat', 'dog'] as const).map((kind) => [name, kind, spot] as const)
      )
  )(
    'finds somewhere beside a pet at %s (the %s), to one side of it on the screen',
    (_name, kind, spot) => {
      const beside = besidePet(spot, kind, STATIONS.door.spot);
      expect(beside).not.toBeNull();
      if (beside) {
        expect(isWalkable(beside)).toBe(true);
        expect(dist(beside, spot)).toBeCloseTo(PAT_GAP[kind] / Math.SQRT2, 1);
        // Across the floor's diagonal: well across the screen from it,
        // hardly any nearer you or further back.
        const across = Math.abs(beside.x - spot.x - (beside.y - spot.y));
        const depth = Math.abs(beside.x - spot.x + (beside.y - spot.y));
        expect(depth).toBeLessThan(across / 5);
      }
    }
  );
});

describe('you with the pets', () => {
  /** Every frame of a run, the human and the pets in it. */
  function frames(seed: number, ms = RUN_MS): OfficeFrame[] {
    const { clock, director } = office(seed);
    const out: OfficeFrame[] = [];
    run(director, clock, ms, (frame) => out.push(frame));
    return out;
  }

  const runsBySeed = new Map(SEEDS.map((seed) => [seed, frames(seed)]));
  const withPet = (frame: OfficeFrame): PetView | undefined => {
    const act = frame.human.activity;
    return act?.id === 'human-pet' ? frame.pets.find((p) => p.id === act.pet) : undefined;
  };

  it.each(SEEDS)('has you pat a pet, and the pet take it (seed %d)', (seed) => {
    const pats = (runsBySeed.get(seed) ?? []).filter(
      (f) => f.human.activity?.act === 'pat' && withPet(f)
    );
    expect(pats.length).toBeGreaterThan(0);
    for (const f of pats) {
      const pet = withPet(f) as PetView;
      // Beside it, a hand's reach off: a touch further than an avatar stands.
      expect(dist(f.human.pos, pet.pos)).toBeLessThan(0.9);
      expect(dist(f.human.pos, pet.pos)).toBeGreaterThan(PAT_GAP[pet.kind] / Math.SQRT2);
    }
    expect(pats.some((f) => withPet(f)?.mood !== undefined)).toBe(true);
  });

  it('has you play with a pet: the cat chasing your wand, the dog fetching your ball', () => {
    const games = SEEDS.flatMap((seed) => runsBySeed.get(seed) ?? []).filter(
      (f) => f.human.activity?.act === 'play' && withPet(f)
    );
    expect(games.length).toBeGreaterThan(0);
    for (const f of games) {
      const pet = withPet(f) as PetView;
      if (pet.kind === 'cat') {
        expect(f.human.activity?.prop).toBe('wand');
        expect(pet.game?.kind).toBe('wand');
        expect(dist(f.human.pos, pet.pos)).toBeLessThan(1.8);
      } else if (pet.game) {
        expect(pet.game.with).toBe('human');
        expect(f.human.activity?.prop).toBe(pet.game.stage === 'ready' ? 'ball' : undefined);
      }
    }
    expect(games.some((f) => withPet(f)?.game?.stage === 'out')).toBe(true);
  });

  it.each(SEEDS)('has you back at one of your spots whenever settled (seed %d)', (seed) => {
    const spots = HUMAN_SPOTS.map((s) => s.spot);
    for (const f of runsBySeed.get(seed) ?? []) {
      if (f.human.activity?.id === 'human') {
        expect(spots.some((s) => dist(s, f.human.pos) < 1e-6)).toBe(true);
      }
    }
  });

  it('leaves the pets alone with no idle life', () => {
    const clock = manualClock(1000);
    const director = new Director({ clock, rng: seededRng(7) });
    run(director, clock, 10 * 60_000, (frame) => {
      expect(frame.human.activity?.id).not.toBe('human-pet');
    });
  });
});

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
