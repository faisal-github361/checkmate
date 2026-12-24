// محرك Stockfish 11 الحقيقي (WASM أحادي الخيط، حزمة stockfish@11.0.0 من
// nmrugg/stockfish.js، مرخص GPL-3.0 — انظر README) يعمل في Web Worker ويتكلم UCI.
// في بيئة تدقيق المساحة لم يكتمل تحميل الـ Worker (timeout) فاستُخدم البديل؛
// إن تعذر تحميله في أي بيئة عرض، يرجع التحليل واللعب للمحرك المدمج ويُعرض ذلك صراحة.

import engineJsSource from "stockfish/src/stockfish.js" with { type: "text" };
import engineWasmUrl from "stockfish/src/stockfish.wasm" with { type: "file" };

function wasmUrl(): string {
  // ملف الـ wasm يجلس بجانب حزمة JS في مجلد assets، فنحله نسبة لرابط الحزمة
  // لا لعنوان الصفحة (قد ينتهي دون شرطة مائلة فينكسر المسار النسبي)
  const fileName = engineWasmUrl.split("/").pop() ?? engineWasmUrl;
  const script = Array.from(document.scripts).find((el) => el.src.includes("/assets/"));
  if (script) return new URL(fileName, script.src).href;
  return new URL(engineWasmUrl, window.location.href).href;
}

export interface EngineResult {
  bestMove: string | null;
  /** التقييم بالسنتي بيدق من منظور صاحب الدور */
  scoreCp: number | null;
  /** مات في N نقلة لصاحب الدور (سالب إن كان سيُمات) */
  mate: number | null;
  depth: number;
  pv: string[];
}

let worker: Worker | null = null;
let ready: Promise<boolean> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let failed = false;
let failureReason = "";
export function stockfishFailureReason(): string {
  return failureReason;
}

function init(): Promise<boolean> {
  if (failed) return Promise.resolve(false);
  if (ready) return ready;
  ready = new Promise<boolean>((resolve) => {
    try {
      // كود المحرك مضمّن نصاً (بيئة البناء تقبل حزمة JS واحدة) ويعمل من Blob Worker،
      // ويقرأ مسار الـ wasm من hash رابط الـ Worker
      const blob = new Blob([engineJsSource], { type: "text/javascript" });
      worker = new Worker(`${URL.createObjectURL(blob)}#${wasmUrl()}`);
    } catch (err) {
      failed = true;
      failureReason = err instanceof Error ? err.message : "worker-create";
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      failed = true;
      failureReason = "timeout";
      worker?.terminate();
      worker = null;
      resolve(false);
    }, 8000);
    const onMessage = (event: MessageEvent) => {
      const line = String(event.data ?? "");
      if (line.includes("uciok")) {
        worker?.postMessage("setoption name Threads value 1");
        worker?.postMessage("setoption name Hash value 32");
        worker?.postMessage("isready");
      } else if (line.includes("readyok")) {
        clearTimeout(timer);
        worker?.removeEventListener("message", onMessage);
        resolve(true);
      }
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", (event) => {
      clearTimeout(timer);
      failed = true;
      failureReason = event.message || "worker-error";
      resolve(false);
    });
    worker.postMessage("uci");
  });
  return ready;
}

export async function stockfishAvailable(): Promise<boolean> {
  return init();
}

interface SearchOptions {
  depth?: number;
  movetimeMs?: number;
  /** Skill Level من ٠ إلى ٢٠ (٢٠ = القوة الكاملة) */
  skill?: number;
}

async function search(fen: string, options: SearchOptions): Promise<EngineResult | null> {
  if (!(await init()) || !worker) return null;
  const w = worker;
  return new Promise<EngineResult | null>((resolve) => {
    let scoreCp: number | null = null;
    let mate: number | null = null;
    let depth = 0;
    let pv: string[] = [];
    const timeoutMs = (options.movetimeMs ?? 1000) + 15000;
    const timer = setTimeout(() => {
      cleanup();
      resolve(null);
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      w.removeEventListener("message", onMessage);
    };
    const onMessage = (event: MessageEvent) => {
      const line = String(event.data ?? "");
      if (line.startsWith("info ") && line.includes(" score ")) {
        const depthMatch = line.match(/\bdepth (\d+)/);
        const cpMatch = line.match(/\bscore cp (-?\d+)/);
        const mateMatch = line.match(/\bscore mate (-?\d+)/);
        const pvMatch = line.match(/\bpv ((?:[a-h][1-8][a-h][1-8][qrbn]?\s?)+)/);
        if (depthMatch) depth = Number(depthMatch[1]);
        if (cpMatch) {
          scoreCp = Number(cpMatch[1]);
          mate = null;
        }
        if (mateMatch) {
          mate = Number(mateMatch[1]);
          scoreCp = null;
        }
        if (pvMatch?.[1]) pv = pvMatch[1].trim().split(/\s+/);
      } else if (line.startsWith("bestmove")) {
        cleanup();
        const best = line.split(/\s+/)[1];
        resolve({
          bestMove: best && best !== "(none)" ? best : null,
          scoreCp,
          mate,
          depth,
          pv,
        });
      }
    };
    w.addEventListener("message", onMessage);
    if (options.skill !== undefined) {
      w.postMessage(`setoption name Skill Level value ${options.skill}`);
    }
    w.postMessage(`position fen ${fen}`);
    const goParts = ["go"];
    if (options.depth) goParts.push(`depth ${options.depth}`);
    if (options.movetimeMs) goParts.push(`movetime ${options.movetimeMs}`);
    if (!options.depth && !options.movetimeMs) goParts.push("depth 12");
    w.postMessage(goParts.join(" "));
  });
}

/** بحث متسلسل آمن: طلب واحد في كل مرة حتى لا تتداخل الردود. */
export function stockfishSearch(
  fen: string,
  options: SearchOptions,
): Promise<EngineResult | null> {
  const run = queue.then(() => search(fen, options));
  queue = run.catch(() => null);
  return run;
}

export function stockfishNewGame() {
  if (worker && !failed) worker.postMessage("ucinewgame");
}
