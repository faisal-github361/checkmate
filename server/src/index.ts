// خادم checkmate.net المستقل (Bun): يقدّم الواجهة المبنية من client/dist
// وإجراءات اللعب على POST /api/actions، وفحص صحة على GET /healthz.
// يعمل على Railway وغيرها: المنفذ من PORT، وقاعدة البيانات من DATABASE_PATH.

import { existsSync } from "node:fs";
import { join, normalize } from "node:path";
import { Actions } from "./actions";
import { databasePath, openDatabase } from "./db";
import type { ActionsModule, Ctx } from "./framework";

const port = Number(process.env.PORT ?? 3000);
const distDir = join(import.meta.dir, "..", "..", "client", "dist");
const indexHtml = join(distDir, "index.html");

const db = openDatabase();
const ctx: Ctx = { db };
const actions = Actions as ActionsModule;

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  // Stockfish يعمل في Blob Worker ويجمّع WASM، فلا بد من السماح بهما صراحة
  "content-security-policy": [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "font-src 'self' data:",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; "),
};

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: SECURITY_HEADERS });
}

// ---------- in-memory rate limiting ----------
// Sliding window per key; single-instance deployment, entries expire with
// their window. Login keeps its per-username failed-attempt limit in
// actions.ts too — this layer adds the IP dimension and caps creation spam.
const rateBuckets = new Map<string, number[]>();
function rateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (rateBuckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= limit) {
    rateBuckets.set(key, list);
    return true;
  }
  list.push(now);
  rateBuckets.set(key, list);
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) {
      if (v.every((t) => now - t >= windowMs)) rateBuckets.delete(k);
    }
  }
  return false;
}

type RateRule = { limit: number; windowMs: number; key: (ip: string, args: Record<string, unknown>) => string; message: string };
const RATE_RULES: Record<string, RateRule> = {
  login: {
    limit: 10,
    windowMs: 10 * 60 * 1000,
    // Keyed by account (not IP) so rotating source IPs can't bypass it;
    // actions.ts separately limits failed attempts per username too.
    key: (_ip, args) => `login:${String(args.username ?? "").toLowerCase().slice(0, 64)}`,
    message: "محاولات دخول كثيرة، انتظر ١٠ دقائق وحاول مرة ثانية.",
  },
  register: {
    limit: 5,
    windowMs: 60 * 60 * 1000,
    key: (ip) => `register:${ip}`,
    message: "أنشأت حسابات كثيرة، انتظر ساعة وحاول مرة ثانية.",
  },
  createOnlineMatch: {
    limit: 20,
    windowMs: 10 * 60 * 1000,
    key: (ip, args) => `match:${String(args.sessionToken ?? ip).slice(0, 64)}`,
    message: "أنشأت مباريات كثيرة بسرعة، انتظر قليلاً وحاول مرة ثانية.",
  },
  findMatch: {
    limit: 30,
    windowMs: 10 * 60 * 1000,
    key: (ip, args) => `find:${String(args.sessionToken ?? ip).slice(0, 64)}`,
    message: "طلبات بحث كثيرة بسرعة، انتظر قليلاً وحاول مرة ثانية.",
  },
  onlineMove: {
    // Generous: bullet games move fast; this only stops scripted spam.
    limit: 180,
    windowMs: 60 * 1000,
    key: (ip, args) => `move:${String(args.token ?? ip).slice(0, 64)}`,
    message: "نقلات كثيرة بسرعة غير طبيعية، انتظر دقيقة وحاول مرة ثانية.",
  },
  joinOnlineMatch: {
    limit: 30,
    windowMs: 10 * 60 * 1000,
    key: (ip) => `join:${ip}`,
    message: "محاولات انضمام كثيرة، انتظر قليلاً وحاول مرة ثانية.",
  },
};

const MAX_BODY_BYTES = 256 * 1024;

async function handleAction(
  req: Request,
  srv: { requestIP: (r: Request) => { address: string } | null },
): Promise<Response> {
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return json({ error: "الطلب كبير جداً." }, 413);
  // Streamed cap too, so a chunked body without content-length can't bypass it.
  let text = "";
  if (req.body) {
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return json({ error: "الطلب كبير جداً." }, 413);
      }
      chunks.push(value);
    }
    text = new TextDecoder().decode(
      chunks.reduce((acc, c) => {
        const merged = new Uint8Array(acc.length + c.length);
        merged.set(acc);
        merged.set(c, acc.length);
        return merged;
      }, new Uint8Array()),
    );
  }
  let payload: { action?: unknown; args?: unknown };
  try {
    payload = JSON.parse(text) as typeof payload;
  } catch {
    return json({ error: "طلب غير صالح." }, 400);
  }
  const name = typeof payload.action === "string" ? payload.action : "";
  const action = actions[name];
  if (!action) return json({ error: "إجراء غير معروف." }, 404);
  const rule = RATE_RULES[name];
  if (rule) {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      srv.requestIP(req)?.address ||
      "unknown";
    const args =
      payload.args && typeof payload.args === "object" && !Array.isArray(payload.args)
        ? (payload.args as Record<string, unknown>)
        : {};
    if (rateLimited(rule.key(ip, args), rule.limit, rule.windowMs)) {
      return json({ error: rule.message }, 429);
    }
  }
  const parsed = action.request.safeParse(payload.args ?? {});
  if (!parsed.success) {
    return json({ error: "بيانات الطلب غير صالحة، حدّث الصفحة وحاول مرة ثانية." }, 400);
  }
  try {
    const result = await action.handler(ctx, parsed.data);
    const checked = action.response.safeParse(result);
    if (!checked.success) {
      console.error(`action ${name} returned an invalid response`, checked.error);
      return json({ error: "حدث خطأ في الخادم، حاول مرة ثانية." }, 500);
    }
    return json(checked.data);
  } catch (err) {
    // أخطاء الإجراءات رسائل عربية موجهة للاعب كما هي
    if (err instanceof Error && err.message) return json({ error: err.message }, 400);
    console.error(`action ${name} failed`, err);
    return json({ error: "حدث خطأ في الخادم، حاول مرة ثانية." }, 500);
  }
}

async function serveStatic(pathname: string): Promise<Response> {
  const relative = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, "");
  const filePath = join(distDir, relative);
  if (filePath.startsWith(distDir) && existsSync(filePath)) {
    const file = Bun.file(filePath);
    if (await file.exists()) {
      const immutable = relative.startsWith("assets/");
      return new Response(file, {
        headers: {
          ...SECURITY_HEADERS,
          "cache-control": immutable
            ? "public, max-age=31536000, immutable"
            : "public, max-age=3600",
        },
      });
    }
  }
  // أي مسار آخر: صفحة التطبيق (تنقل داخلي)
  if (existsSync(indexHtml)) {
    return new Response(Bun.file(indexHtml), {
      headers: { ...SECURITY_HEADERS, "cache-control": "no-cache" },
    });
  }
  return new Response("الواجهة غير مبنية بعد: شغّل bun run build", {
    status: 503,
    headers: SECURITY_HEADERS,
  });
}

const server = Bun.serve({
  port,
  hostname: "0.0.0.0",
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return json({ ok: true });
    if (url.pathname === "/api/actions") {
      if (req.method !== "POST") return json({ error: "طريقة غير مدعومة." }, 405);
      return handleAction(req, srv);
    }
    if (url.pathname.startsWith("/api/")) return json({ error: "غير موجود." }, 404);
    if (req.method !== "GET" && req.method !== "HEAD") {
      return json({ error: "طريقة غير مدعومة." }, 405);
    }
    return serveStatic(url.pathname === "/" ? "/index.html" : url.pathname);
  },
});

console.log(`checkmate.net listening on http://0.0.0.0:${server.port}`);
console.log(`database: ${databasePath()}`);
if (process.env.NODE_ENV === "production" && !process.env.DATABASE_PATH) {
  console.warn(
    "تحذير: DATABASE_PATH غير مضبوط، البيانات على قرص مؤقت وقد تضيع عند إعادة النشر. " +
      "على Railway ركّب Volume على /data واضبط DATABASE_PATH=/data/checkmate.db",
  );
}
