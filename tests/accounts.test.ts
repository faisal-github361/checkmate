import { describe, expect, test } from "bun:test";
import { ELO_START, eloDelta, eloNext, kFactor, ratingWindow } from "../server/src/elo";
import { hashPassword, hashToken, newSessionToken, verifyPassword } from "../server/src/auth";

describe("Elo", () => {
  test("يبدأ من ١٠٠ وهو الحد الأدنى", () => {
    expect(ELO_START).toBe(100);
    expect(eloNext(100, 100, 0, 0)).toEqual({ next: 100, delta: 0 });
  });

  test("فوز متساويين جدد: +٢٠ بـ K=40", () => {
    expect(eloDelta(100, 100, 1, 0)).toBe(20);
    expect(eloNext(100, 100, 1, 0)).toEqual({ next: 120, delta: 20 });
  });

  test("K-factor: ٤٠ للجدد، ٢٠ للمستقرين، ١٠ فوق ٢٤٠٠", () => {
    expect(kFactor(100, 0)).toBe(40);
    expect(kFactor(100, 29)).toBe(40);
    expect(kFactor(100, 30)).toBe(20);
    expect(kFactor(2400, 5)).toBe(10);
  });

  test("التعادل ضد الأقوى يكسب نقاطاً وضد الأضعف يخسر", () => {
    expect(eloDelta(100, 300, 0.5, 0)).toBeGreaterThan(0);
    expect(eloDelta(300, 100, 0.5, 0)).toBeLessThan(0);
  });

  test("نافذة المطابقة تتسع مع الانتظار وتقف عند ١٠٠٠", () => {
    expect(ratingWindow(0)).toBe(200);
    expect(ratingWindow(5000)).toBe(250);
    expect(ratingWindow(10 * 60 * 1000)).toBe(1000);
  });
});

describe("كلمات المرور والجلسات", () => {
  test("التجزئة لا تحتوي كلمة المرور وتتحقق منها", async () => {
    const stored = await hashPassword("chess1234");
    expect(stored).not.toContain("chess1234");
    expect(stored.startsWith("pbkdf2$")).toBe(true);
    expect(await verifyPassword("chess1234", stored)).toBe(true);
    expect(await verifyPassword("wrong1234", stored)).toBe(false);
  });

  test("ملح فريد: نفس كلمة المرور تعطي تجزئتين مختلفتين", async () => {
    const a = await hashPassword("chess1234");
    const b = await hashPassword("chess1234");
    expect(a).not.toBe(b);
  });

  test("توكنات الجلسة عشوائية وتجزئتها ثابتة", async () => {
    const a = newSessionToken();
    const b = newSessionToken();
    expect(a).not.toBe(b);
    expect(a.length).toBe(64);
    expect(await hashToken(a)).toBe(await hashToken(a));
    expect(await hashToken(a)).not.toBe(a);
  });
});
