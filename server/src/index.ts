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

async function handleAction(req: Request): Promise<Response> {
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > 256 * 1024) return json({ error: "الطلب كبير جداً." }, 413);
  let payload: { action?: unknown; args?: unknown };
  try {
    payload = (await req.json()) as typeof payload;
  } catch {
    return json({ error: "طلب غير صالح." }, 400);
  }
  const name = typeof payload.action === "string" ? payload.action : "";
  const action = actions[name];
  if (!action) return json({ error: "إجراء غير معروف." }, 404);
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
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return json({ ok: true });
    if (url.pathname === "/api/actions") {
      if (req.method !== "POST") return json({ error: "طريقة غير مدعومة." }, 405);
      return handleAction(req);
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
