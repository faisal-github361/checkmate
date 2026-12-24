import { PUZZLES, type Puzzle } from "../../server/src/puzzleCatalog";

export { PUZZLES, type Puzzle };

/** الألغاز تتجدد كل ١٢ ساعة: مجموعة جديدة عند منتصف الليل وعند الظهر بتوقيت الجهاز. */
export const PUZZLE_SET_SIZE = 6;
const SLOTS_PER_CYCLE = PUZZLES.length / PUZZLE_SET_SIZE; // ٦ مجموعات تغطي كل الألغاز
const EPOCH_DAY = Math.floor(Date.UTC(2020, 0, 1) / 86400000);

export interface PuzzleRotation {
  /** رقم فترة الـ١٢ ساعة الحالية */
  slot: number;
  /** ألغاز الفترة الحالية (٦: نصفها مات في نقلة ونصفها في نقلتين) */
  puzzles: Puzzle[];
  /** لغز الفترة المميز */
  featured: Puzzle;
  /** موعد وصول المجموعة التالية */
  nextChangeAt: Date;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * ترتيب دورة كاملة (٦ فترات = ٣ أيام) يغطي كل الألغاز مرة واحدة،
 * بخلط مختلف كل دورة، وبشرط ألا يتكرر أي لغز بين آخر مجموعة في الدورة
 * السابقة وأول مجموعة في هذه الدورة.
 */
function cycleOrder(cycle: number): Puzzle[] {
  const mate1 = PUZZLES.filter((p) => p.mateIn === 1);
  const mate2 = PUZZLES.filter((p) => p.mateIn === 2);
  let previousLastSet = new Set<string>();
  let order: Puzzle[] = [];
  for (let c = 0; c <= cycle; c++) {
    for (let attempt = 0; ; attempt++) {
      const rand = mulberry32((c + 1) * 2654435761 + attempt * 40503);
      const ones = shuffled(mate1, rand);
      const twos = shuffled(mate2, rand);
      const candidate: Puzzle[] = [];
      for (let slot = 0; slot < SLOTS_PER_CYCLE; slot++) {
        for (let i = 0; i < PUZZLE_SET_SIZE / 2; i++) {
          candidate.push(ones[slot * 3 + i]!, twos[slot * 3 + i]!);
        }
      }
      const firstSet = candidate.slice(0, PUZZLE_SET_SIZE);
      if (attempt >= 60 || firstSet.every((p) => !previousLastSet.has(p.id))) {
        order = candidate;
        break;
      }
    }
    previousLastSet = new Set(order.slice(-PUZZLE_SET_SIZE).map((p) => p.id));
  }
  return order;
}

let rotationCache: PuzzleRotation | null = null;

export function puzzleRotation(now = new Date()): PuzzleRotation {
  const half = now.getHours() >= 12 ? 1 : 0;
  const dayNumber = Math.floor(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000,
  );
  const slot = (dayNumber - EPOCH_DAY) * 2 + half;
  if (rotationCache && rotationCache.slot === slot) return rotationCache;
  const cycle = Math.floor(slot / SLOTS_PER_CYCLE);
  const chunk = ((slot % SLOTS_PER_CYCLE) + SLOTS_PER_CYCLE) % SLOTS_PER_CYCLE;
  const order = cycleOrder(Math.max(0, cycle));
  const puzzles = order.slice(chunk * PUZZLE_SET_SIZE, (chunk + 1) * PUZZLE_SET_SIZE);
  const featured = puzzles.find((p) => p.mateIn === 2) ?? puzzles[0] ?? PUZZLES[0]!;
  const nextChangeAt = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    half === 1 ? 24 : 12,
  );
  rotationCache = { slot, puzzles, featured, nextChangeAt };
  return rotationCache;
}
