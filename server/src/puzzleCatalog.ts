// كتالوج الألغاز المشترك: العميل يعرضه والخادم يتحقق من الحل عليه.
export interface Puzzle {
  id: string;
  title: string;
  fen: string;
  mateIn: 1 | 2;
}

// كل وضعية موثقة بمحرك اللعبة: المات ممكن في العدد المذكور وغير ممكن في أقل منه.
export const PUZZLES: Puzzle[] = [
  { id: "back-rank", title: "الصف الأخير", fen: "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1", mateIn: 1 },
  { id: "queen-corner", title: "الملكة في الزاوية", fen: "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1", mateIn: 1 },
  { id: "rook-corner", title: "قلعة وملك", fen: "2k5/8/2K5/8/8/8/8/7R w - - 0 1", mateIn: 1 },
  { id: "arabian", title: "المات العربي", fen: "7k/7p/5N2/8/8/8/8/6RK w - - 0 1", mateIn: 1 },
  { id: "epaulette", title: "ملك محاصر بقلعتيه", fen: "3rkr2/8/3Q4/6B1/8/8/8/6K1 w - - 0 1", mateIn: 1 },
  { id: "promotion", title: "ترقية البيدق", fen: "7k/5P2/6K1/8/8/8/8/8 w - - 0 1", mateIn: 1 },
  { id: "black-back-rank", title: "الأسود يلعب ويميت", fen: "3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1", mateIn: 1 },
  { id: "fools-mate", title: "مات الأحمق", fen: "rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b - - 0 1", mateIn: 1 },
  { id: "scholars-mate", title: "مات العالِم", fen: "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w - - 0 1", mateIn: 1 },
  { id: "boden", title: "مات بودن", fen: "2kr4/3p4/8/8/2B2B2/8/8/4K3 w - - 0 1", mateIn: 1 },
  { id: "opera", title: "مات الأوبرا", fen: "3rkr2/5ppp/8/6B1/8/8/8/3R2K1 w - - 0 1", mateIn: 1 },
  { id: "pawn-mates", title: "البيدق يميت", fen: "7k/8/4B1PK/8/8/8/8/8 w - - 0 1", mateIn: 1 },
  { id: "knight-guards-rook", title: "الحصان يحمي القلعة", fen: "k7/p7/2N5/8/8/8/8/1R5K w - - 0 1", mateIn: 1 },
  { id: "ladder-rooks", title: "سلّم القلاع", fen: "6k1/8/6K1/8/8/8/8/R6R w - - 0 1", mateIn: 1 },
  { id: "discovered", title: "كش مكشوف قاتل", fen: "R3N1k1/5ppp/8/8/8/8/8/6K1 w - - 0 1", mateIn: 1 },
  { id: "black-ladder", title: "سلّم الأسود", fen: "r6r/8/8/8/8/6k1/8/6K1 b - - 0 1", mateIn: 1 },
  { id: "rook-knight", title: "قلعة وحصان", fen: "7k/6pp/5N2/8/8/8/8/7R w - - 0 1", mateIn: 1 },
  { id: "queen-breaks", title: "الملكة تخترق", fen: "6k1/6pp/6Q1/8/8/8/8/6K1 w - - 0 1", mateIn: 1 },
  { id: "smothered", title: "المات المخنوق", fen: "5r1k/6pp/7N/8/8/1Q6/8/6K1 w - - 0 1", mateIn: 2 },
  { id: "bishop-queen", title: "الفيل يفتح الطريق", fen: "6k1/5p1p/6pQ/8/8/8/8/2B3K1 w - - 0 1", mateIn: 2 },
  { id: "queen-sac-rooks", title: "تضحية الملكة", fen: "r5k1/5ppp/8/8/8/3Q4/8/3RR1K1 w - - 0 1", mateIn: 2 },
  { id: "greek-gift", title: "هدية الفيل", fen: "6k1/5ppp/8/6NQ/8/3B4/8/6K1 w - - 0 1", mateIn: 2 },
  { id: "black-queen-sac", title: "تضحية الأسود", fen: "3rr1k1/8/3q4/8/8/8/5PPP/R5K1 b - - 0 1", mateIn: 2 },
  { id: "deflection-queen", title: "إبعاد الحارس", fen: "6k1/5rpp/8/8/8/B7/8/3Q2K1 w - - 0 1", mateIn: 2 },
  { id: "black-deflection-queen", title: "إبعاد حارس الأسود", fen: "3q2k1/8/b7/8/8/8/5RPP/6K1 b - - 0 1", mateIn: 2 },
  { id: "promotion-sac", title: "تضحية ثم ترقية", fen: "5r1k/5P1p/8/8/8/1B6/8/6RK w - - 0 1", mateIn: 2 },
  { id: "black-promotion-sac", title: "تضحية الأسود وترقيته", fen: "6rk/8/1b6/8/8/8/5p1P/5R1K b - - 0 1", mateIn: 2 },
  { id: "smothered-far", title: "المخنوق من بعيد", fen: "5r1k/6pp/7N/8/8/8/Q7/6K1 w - - 0 1", mateIn: 2 },
  { id: "smothered-black", title: "المخنوق بالأسود", fen: "6k1/8/1q6/8/8/7n/6PP/5R1K b - - 0 1", mateIn: 2 },
  { id: "rook-vs-rook", title: "قلعة ضد قلعة", fen: "6k1/5rpp/8/8/8/B7/8/3R2K1 w - - 0 1", mateIn: 2 },
  { id: "black-rook-vs-rook", title: "قلعة الأسود ضد قلعة", fen: "3r2k1/8/b7/8/8/8/5RPP/6K1 b - - 0 1", mateIn: 2 },
  { id: "bishop-queen-black", title: "فيل الأسود يفتح الطريق", fen: "2b3k1/8/8/8/8/6Pq/5P1P/6K1 b - - 0 1", mateIn: 2 },
  { id: "greek-gift-black", title: "هدية فيل الأسود", fen: "6k1/8/3b4/8/6nq/8/5PPP/6K1 b - - 0 1", mateIn: 2 },
  { id: "smothered-mirror", title: "المخنوق في اليسار", fen: "k1r5/pp6/N7/8/8/6Q1/8/1K6 w - - 0 1", mateIn: 2 },
  { id: "bishop-queen-mirror", title: "الفيل يفتح الطريق يساراً", fen: "1k6/p1p5/Qp6/8/8/8/8/1K3B2 w - - 0 1", mateIn: 2 },
  { id: "greek-gift-mirror", title: "هدية الفيل يساراً", fen: "1k6/ppp5/8/QN6/8/4B3/8/1K6 w - - 0 1", mateIn: 2 },
];

