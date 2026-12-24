// نظام Elo في checkmate.net:
// - تقييم الحساب الجديد يبدأ من ١٠٠ في كل فئة على حدة (bullet / blitz / rapid)،
//   و١٠٠ هي أيضاً الحد الأدنى الذي لا ينزل التقييم عنه.
// - K-factor على طريقة FIDE: ٤٠ للاعب الجديد (أقل من ٣٠ مباراة مصنفة)،
//   ٢٠ للاعب المستقر، و١٠ لمن بلغ تقييمه ٢٤٠٠ فأعلى.
// - التحديث يحدث مرة واحدة فقط عند انتهاء مباراة مطابقة مصنفة، ويحسبه الخادم.

export const ELO_START = 100;
export const ELO_FLOOR = 100;

export function kFactor(rating: number, ratedGames: number): number {
  if (rating >= 2400) return 10;
  if (ratedGames < 30) return 40;
  return 20;
}

export function expectedScore(rating: number, opponentRating: number): number {
  return 1 / (1 + Math.pow(10, (opponentRating - rating) / 400));
}

/** تغير التقييم قبل تطبيق الحد الأدنى. score: ١ فوز، ٠٫٥ تعادل، ٠ خسارة. */
export function eloDelta(
  rating: number,
  opponentRating: number,
  score: number,
  ratedGames: number,
): number {
  return Math.round(kFactor(rating, ratedGames) * (score - expectedScore(rating, opponentRating)));
}

/** التقييم الجديد بعد مباراة، مع الحد الأدنى ١٠٠. */
export function eloNext(
  rating: number,
  opponentRating: number,
  score: number,
  ratedGames: number,
): { next: number; delta: number } {
  const next = Math.max(ELO_FLOOR, rating + eloDelta(rating, opponentRating, score, ratedGames));
  return { next, delta: next - rating };
}

/** نافذة قرب التقييم للمطابقة: تبدأ ±٢٠٠ وتتسع ٥٠ كل ٥ ثواني انتظار حتى ±١٠٠٠. */
export function ratingWindow(waitedMs: number): number {
  return Math.min(1000, 200 + Math.floor(Math.max(0, waitedMs) / 5000) * 50);
}
