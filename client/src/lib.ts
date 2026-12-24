export type Difficulty = "easy" | "medium" | "hard";

export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  easy: "سهل",
  medium: "متوسط",
  hard: "صعب",
};

export const DIFFICULTY_RATING: Record<Difficulty, number> = {
  easy: 400,
  medium: 800,
  hard: 1300,
};

export const TIME_OPTIONS = [1, 3, 5, 10, 30] as const;

export function timeLabel(minutes: number): string {
  if (minutes === 1) return "دقيقة واحدة";
  if (minutes === 3) return "٣ دقائق";
  if (minutes === 5) return "٥ دقائق";
  if (minutes === 10) return "١٠ دقائق";
  if (minutes === 30) return "٣٠ دقيقة";
  return `${arNum(minutes)} دقيقة`;
}

export function categoryLabel(minutes: number): string {
  if (minutes <= 1) return "طلقة";
  if (minutes <= 5) return "خاطف";
  return "سريع";
}

/** أرقام عربية مشرقية: 274 ← ٢٧٤ */
export function arNum(value: number): string {
  return String(Math.round(value)).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)] ?? d);
}

export function arSigned(value: number): string {
  if (value > 0) return `+${arNum(value)}`;
  if (value < 0) return `-${arNum(-value)}`;
  return "٠";
}

/** عدّاد تنازلي بالعربية: «٥ س ٢٣ د» أو «٤٥ د» */
export function formatCountdown(ms: number): string {
  const totalMinutes = Math.max(0, Math.floor(ms / 60000));
  if (totalMinutes < 1) return "أقل من دقيقة";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${arNum(minutes)} د`;
  if (minutes === 0) return `${arNum(hours)} س`;
  return `${arNum(hours)} س ${arNum(minutes)} د`;
}

/** اهتزاز خفيف على الجوال عند الأحداث المهمة (إن دعمه الجهاز) */
export function buzz(pattern: number | number[] = 15): void {
  if (!getPrefs().vibration) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // جهاز لا يدعم الاهتزاز
  }
}

/** ساعة المباراة: 9:41 أو 0:07.3 عند اقتراب النهاية */
export function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSeconds = Math.floor(clamped / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (clamped < 20000) {
    const tenths = Math.floor((clamped % 1000) / 100);
    return `${minutes}:${String(seconds).padStart(2, "0")}.${tenths}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** تفضيلات الصوت والاهتزاز وتقليل الحركة، محفوظة على الجهاز */
export interface Prefs {
  sound: boolean;
  vibration: boolean;
  reduceMotion: boolean;
  /** تأكيد قبل الاستسلام */
  confirmResign: boolean;
  /** ترقية البيدق لملكة تلقائياً دون منتقي */
  autoQueen: boolean;
  /** إظهار نقاط النقلات القانونية على الرقعة */
  showLegalMoves: boolean;
}

const PREFS_KEY = "checkmate-prefs";
let prefsCache: Prefs | null = null;

export function getPrefs(): Prefs {
  if (prefsCache) return prefsCache;
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<Prefs>;
    prefsCache = {
      sound: raw.sound !== false,
      vibration: raw.vibration !== false,
      reduceMotion: raw.reduceMotion === true,
      confirmResign: raw.confirmResign !== false,
      autoQueen: raw.autoQueen === true,
      showLegalMoves: raw.showLegalMoves !== false,
    };
  } catch {
    prefsCache = {
      sound: true,
      vibration: true,
      reduceMotion: false,
      confirmResign: true,
      autoQueen: false,
      showLegalMoves: true,
    };
  }
  return prefsCache;
}

export function setPrefs(next: Prefs): void {
  prefsCache = next;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // التخزين غير متاح
  }
  document.documentElement.classList.toggle("reduce-motion", next.reduceMotion);
}

export function applyPrefs(): void {
  document.documentElement.classList.toggle("reduce-motion", getPrefs().reduceMotion);
}

let audioCtx: AudioContext | null = null;

/** نغمة قصيرة لأحداث اللعب (نقلة/أخذ/كش/حل) إن كان الصوت مفعّلاً */
export function playTone(kind: "move" | "capture" | "check" | "solved" | "wrong"): void {
  if (!getPrefs().sound) return;
  try {
    audioCtx ??= new AudioContext();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    const notes: Record<typeof kind, number[]> = {
      move: [440],
      capture: [330, 220],
      check: [660, 880],
      solved: [523, 659, 784],
      wrong: [196],
    };
    notes[kind].forEach((freq, i) => {
      const osc = audioCtx!.createOscillator();
      const gain = audioCtx!.createGain();
      osc.frequency.value = freq;
      osc.type = "sine";
      const start = audioCtx!.currentTime + i * 0.09;
      gain.gain.setValueAtTime(0.12, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
      osc.connect(gain).connect(audioCtx!.destination);
      osc.start(start);
      osc.stop(start + 0.18);
    });
  } catch {
    // الصوت غير متاح
  }
}
