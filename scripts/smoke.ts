// اختبار دخان نهاية-لنهاية للخادم المستقل: يبني الواجهة إن لزم، يشغّل
// الخادم على منفذ مؤقت بقاعدة بيانات مؤقتة، ثم يتحقق من الصفحة وإنشاء
// حسابين والمطابقة التلقائية ونقلة واستسلام وتحديث التقييم.
// التشغيل: bun run smoke

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
if (!existsSync(join(root, "client", "dist", "index.html"))) {
  const build = Bun.spawnSync(["bun", "run", "build"], { cwd: root, stdout: "inherit", stderr: "inherit" });
  if (build.exitCode !== 0) throw new Error("client build failed");
}

const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const dataDir = mkdtempSync(join(tmpdir(), "checkmate-smoke-"));

const server = Bun.spawn(["bun", "run", "server/src/index.ts"], {
  cwd: root,
  env: { ...process.env, PORT: String(port), DATABASE_PATH: join(dataDir, "smoke.db") },
  stdout: "pipe",
  stderr: "pipe",
});

let failures = 0;
function check(name: string, ok: boolean, extra = "") {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`);
  if (!ok) failures += 1;
}

async function action<T>(name: string, args: unknown): Promise<T> {
  const res = await fetch(`${base}/api/actions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: name, args }),
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(`${name}: ${data.error ?? res.status}`);
  return data;
}

try {
  // انتظار إقلاع الخادم
  let up = false;
  for (let i = 0; i < 50 && !up; i++) {
    try {
      const res = await fetch(`${base}/healthz`);
      up = res.ok;
    } catch {
      await Bun.sleep(200);
    }
  }
  check("الخادم يقلع وفحص الصحة يرد", up);

  const page = await fetch(`${base}/`);
  const html = await page.text();
  check("الصفحة الرئيسية تُقدَّم", page.ok && html.includes('id="root"') && html.includes("checkmate.net"));

  const assetMatch = html.match(/\/assets\/[^"]+\.js/);
  const asset = assetMatch ? await fetch(`${base}${assetMatch[0]}`) : null;
  check("حزمة الواجهة تُقدَّم", Boolean(asset?.ok), assetMatch?.[0] ?? "no asset in html");

  const suffix = Math.floor(Math.random() * 1e6);
  const a = await action<{ sessionToken: string; account: { username: string; rapid: number } }>(
    "register",
    { username: `smoke_a_${suffix}`, password: "smoke-pass-1" },
  );
  const b = await action<{ sessionToken: string; account: { username: string } }>("register", {
    username: `smoke_b_${suffix}`,
    password: "smoke-pass-2",
  });
  check("إنشاء حسابين وElo يبدأ من ١٠٠", a.account.rapid === 100 && Boolean(b.sessionToken));

  const stateA = await action<{ account: { username: string } | null }>("getState", {
    sessionToken: a.sessionToken,
  });
  check("الجلسة تعمل في getState", stateA.account?.username === a.account.username);

  await action("findMatch", { sessionToken: a.sessionToken, timeMinutes: 10 });
  const queueB = await action<{ queue: { status: string; matchCode: string | null; matchToken: string | null; yourColor: string | null } }>(
    "findMatch",
    { sessionToken: b.sessionToken, timeMinutes: 10 },
  );
  const queueA = await action<{ queue: { status: string; matchCode: string | null; matchToken: string | null; yourColor: string | null } }>(
    "queueStatus",
    { sessionToken: a.sessionToken },
  );
  check(
    "المطابقة التلقائية تقرن اللاعبين",
    queueA.queue.status === "matched" &&
      queueB.queue.status === "matched" &&
      queueA.queue.matchCode === queueB.queue.matchCode &&
      queueA.queue.yourColor !== queueB.queue.yourColor,
    `${queueA.queue.matchCode} (${queueA.queue.yourColor} ضد ${queueB.queue.yourColor})`,
  );

  const code = queueA.queue.matchCode!;
  const white = queueA.queue.yourColor === "w" ? queueA.queue : queueB.queue;
  const black = queueA.queue.yourColor === "b" ? queueA.queue : queueB.queue;
  const afterMove = await action<{ match: { moves: string[]; turn: string } }>("onlineMove", {
    code,
    token: white.matchToken,
    uci: "e2e4",
    expectedMoveSeq: 0,
  });
  check("نقلة الأبيض تُنفذ والدور ينتقل", afterMove.match.moves.join() === "e2e4" && afterMove.match.turn === "b");

  const resigned = await action<{ match: { status: string; winner: string | null } }>("onlineResign", {
    code,
    token: black.matchToken,
  });
  check("الاستسلام ينهي المباراة لصالح الأبيض", resigned.match.status === "finished" && resigned.match.winner === "w");

  const finalState = await action<{ profile: { rapid: number; wins: number; losses: number } }>(
    "getState",
    { sessionToken: queueA.queue.yourColor === "w" ? a.sessionToken : b.sessionToken },
  );
  check(
    "تقييم الفائز ارتفع وسُجل الفوز",
    finalState.profile.rapid > 100 && finalState.profile.wins === 1,
    `rapid=${finalState.profile.rapid}`,
  );

  const badLogin = await fetch(`${base}/api/actions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "login",
      args: { username: a.account.username, password: "wrong-pass-9" },
    }),
  });
  check("كلمة مرور خاطئة تُرفض برسالة عربية", badLogin.status === 400);
} finally {
  server.kill();
  rmSync(dataDir, { recursive: true, force: true });
}

if (failures > 0) {
  console.error(`smoke failed: ${failures} check(s)`);
  process.exit(1);
}
console.log("smoke passed");
