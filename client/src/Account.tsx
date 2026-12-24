import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { arNum } from "./lib";
import { ConfirmDialog } from "./Board";

const FIELDS = actionFields<typeof Actions>();

export type Account = NonNullable<ApiResponse<typeof api, "getState">["account"]>;

const SESSION_KEY = "checkmate-session";

export function loadSessionToken(): string | null {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

export function saveSessionToken(token: string | null) {
  try {
    if (token) localStorage.setItem(SESSION_KEY, token);
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    // التخزين غير متاح، الجلسة تبقى لهذه الزيارة فقط
  }
}

function ErrorNote({ text }: { text: string }) {
  if (!text) return null;
  return (
    <p role="alert" className="mt-3 rounded-xl bg-[var(--danger)]/20 px-4 py-3 font-semibold text-red-200">
      {text}
    </p>
  );
}

/** نموذج إنشاء حساب / تسجيل دخول. */
export function AuthPanel({
  onAuth,
  intro,
}: {
  onAuth: (token: string) => void;
  intro?: string;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"login" | "register">("register");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  const auth = useMutation({
    mutationFn: async () =>
      mode === "register"
        ? await api.register({ username: username.trim(), password })
        : await api.login({ username: username.trim(), password }),
    onSuccess: ({ sessionToken }) => {
      setError("");
      setPassword("");
      onAuth(sessionToken);
      queryClient.invalidateQueries({ queryKey: ["state"] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذر إتمام العملية."),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (username.trim().length < 3) {
      setError("اسم المستخدم ٣ حروف على الأقل.");
      return;
    }
    if (mode === "register" && password.length < 8) {
      setError("كلمة المرور ٨ خانات على الأقل، وفيها حرف ورقم.");
      return;
    }
    if (!password) {
      setError("ادخل كلمة المرور.");
      return;
    }
    auth.mutate();
  };

  return (
    <section className="glass-panel p-5" aria-label="الحساب">
      <h3 className="text-lg font-extrabold">👤 حساب اللاعب</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {intro ??
          "بحسابك تلعب أونلاين حقيقي بمطابقة تلقائية، ويبدأ تقييم Elo من ١٠٠ ويتحرك مع نتائجك، وسجلك يبقى محفوظاً."}
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2" role="group" aria-label="نوع الدخول">
        <button
          type="button"
          aria-pressed={mode === "register"}
          onClick={() => setMode("register")}
          className={`btn-card px-3 py-2.5 font-bold ${mode === "register" ? "chip-selected" : ""}`}
        >
          حساب جديد
        </button>
        <button
          type="button"
          aria-pressed={mode === "login"}
          onClick={() => setMode("login")}
          className={`btn-card px-3 py-2.5 font-bold ${mode === "login" ? "chip-selected" : ""}`}
        >
          تسجيل دخول
        </button>
      </div>
      <form onSubmit={submit} className="mt-4 space-y-3">
        <div>
          <label htmlFor="auth-username" className="mb-1 block font-bold">
            اسم المستخدم
          </label>
          <input
            id="auth-username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="مثال: chess_player"
            autoComplete="username"
            dir="ltr"
            {...FIELDS.register.username}
            className="glass-input w-full px-4 py-3 text-left font-semibold"
          />
          {mode === "register" && (
            <p className="mt-1 text-xs text-[var(--dim)]">
              ٣–٢٠ حرفاً: حروف وأرقام و( _ . - ) بدون مسافات، ويظهر للخصوم في المباريات.
            </p>
          )}
        </div>
        <div>
          <label htmlFor="auth-password" className="mb-1 block font-bold">
            كلمة المرور
          </label>
          <input
            id="auth-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            dir="ltr"
            {...FIELDS.register.password}
            className="glass-input w-full px-4 py-3 text-left font-semibold"
          />
          {mode === "register" && (
            <p className="mt-1 text-xs text-[var(--dim)]">
              ٨ خانات على الأقل وفيها حرف ورقم. تُحفظ مجزأة بأمان، ولا أحد يقدر يقرأها.
            </p>
          )}
        </div>
        <button type="submit" disabled={auth.isPending} className="btn-green w-full py-3.5 text-xl">
          {auth.isPending
            ? "جاري…"
            : mode === "register"
              ? "أنشئ الحساب والعب"
              : "سجل دخولي"}
        </button>
      </form>
      <ErrorNote text={error} />
    </section>
  );
}

/** بطاقة ملف اللاعب المسجل: الاسم والتقييمات والسجل وإدارة الحساب. */
export function AccountCard({
  account,
  sessionToken,
  onSessionChange,
}: {
  account: Account;
  sessionToken: string;
  onSessionChange: (token: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : "تعذرت العملية.");

  const logout = useMutation({
    mutationFn: () => api.logout({ sessionToken }),
    onSuccess: () => {
      onSessionChange(null);
      invalidate();
    },
    onError: fail,
  });
  const logoutAll = useMutation({
    mutationFn: () => api.logoutAll({ sessionToken }),
    onSuccess: () => {
      onSessionChange(null);
      invalidate();
    },
    onError: fail,
  });
  const changePassword = useMutation({
    mutationFn: () => api.changePassword({ sessionToken, currentPassword, newPassword }),
    onSuccess: ({ sessionToken: fresh }) => {
      onSessionChange(fresh);
      setShowPasswordForm(false);
      setCurrentPassword("");
      setNewPassword("");
      setNotice("تغيرت كلمة المرور وأُلغيت كل الجلسات القديمة على باقي الأجهزة ✓");
      invalidate();
    },
    onError: fail,
  });
  const deleteAccount = useMutation({
    mutationFn: () => api.deleteAccount({ sessionToken, password: deletePassword, confirm: true }),
    onSuccess: () => {
      onSessionChange(null);
      invalidate();
    },
    onError: fail,
  });
  const resetStats = useMutation({
    mutationFn: () => api.resetAccountStats({ sessionToken, confirm: true }),
    onSuccess: () => {
      setConfirmReset(false);
      setNotice("تصفر حسابك ورجع Elo إلى ١٠٠ ✓");
      invalidate();
    },
    onError: fail,
  });

  const total = account.wins + account.losses + account.draws;

  return (
    <section className="glass-panel p-5" aria-label="ملف اللاعب">
      <div className="flex items-center gap-3">
        <span className="avatar-disc text-xl" aria-hidden="true">
          ♟
        </span>
        <div className="min-w-0">
          <p dir="ltr" className="truncate text-right text-xl font-extrabold">
            {account.username}
          </p>
          <p className="text-sm text-[var(--dim)]">
            عضو منذ{" "}
            {new Date(account.createdAt).toLocaleDateString("ar-SA", {
              day: "numeric",
              month: "long",
              year: "numeric",
            })}{" "}
            · {arNum(total)} مباراة
          </p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-4 gap-2 text-center">
        {(
          [
            ["سريع", account.rapid],
            ["خاطف", account.blitz],
            ["طلقة", account.bullet],
            ["ألغاز", account.puzzleRating],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="glass-tile px-1 py-3">
            <p className="text-xl font-extrabold">{arNum(value)}</p>
            <p className="text-xs font-semibold text-[var(--dim)]">{label}</p>
          </div>
        ))}
      </div>
      <p className="mt-3 text-center font-semibold">
        <span className="text-[var(--accent)]">{arNum(account.wins)} فوز</span>
        {" · "}
        <span className="text-[var(--danger)]">{arNum(account.losses)} خسارة</span>
        {" · "}
        {arNum(account.draws)} تعادل
      </p>
      <p className="mt-2 text-center text-xs text-[var(--dim)]">
        Elo يبدأ من ١٠٠ لكل فئة، و١٠٠ هي الحد الأدنى الذي ما ينزل التقييم عنه. معامل K: ٤٠ لأول ٣٠ مباراة، ثم ٢٠، و١٠ فوق ٢٤٠٠.
      </p>

      {notice && (
        <p role="status" className="mt-3 rounded-xl bg-[var(--accent)]/20 px-4 py-3 font-semibold">
          {notice}
        </p>
      )}
      <ErrorNote text={error} />

      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => logout.mutate()}
          disabled={logout.isPending}
          className="btn-card px-3 py-2.5 font-bold"
        >
          تسجيل خروج
        </button>
        <button
          type="button"
          onClick={() => setShowPasswordForm((v) => !v)}
          aria-expanded={showPasswordForm}
          className="btn-card px-3 py-2.5 font-bold"
        >
          تغيير كلمة المرور
        </button>
        <button
          type="button"
          onClick={() => logoutAll.mutate()}
          disabled={logoutAll.isPending}
          className="btn-card px-3 py-2.5 font-bold"
        >
          خروج من كل الأجهزة
        </button>
        <button
          type="button"
          onClick={() => setConfirmReset(true)}
          className="btn-card px-3 py-2.5 font-bold"
        >
          تصفير حسابي
        </button>
      </div>

      {showPasswordForm && (
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (newPassword.length < 8) {
              setError("كلمة المرور الجديدة ٨ خانات على الأقل، وفيها حرف ورقم.");
              return;
            }
            changePassword.mutate();
          }}
        >
          <div>
            <label htmlFor="current-password" className="mb-1 block font-bold">
              كلمة المرور الحالية
            </label>
            <input
              id="current-password"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              dir="ltr"
              {...FIELDS.changePassword.currentPassword}
              className="glass-input w-full px-4 py-3 text-left font-semibold"
            />
          </div>
          <div>
            <label htmlFor="new-password" className="mb-1 block font-bold">
              كلمة المرور الجديدة
            </label>
            <input
              id="new-password"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              dir="ltr"
              {...FIELDS.changePassword.newPassword}
              className="glass-input w-full px-4 py-3 text-left font-semibold"
            />
            <p className="mt-1 text-xs text-[var(--dim)]">
              عند التغيير تُلغى كل جلساتك القديمة على باقي الأجهزة.
            </p>
          </div>
          <button
            type="submit"
            disabled={changePassword.isPending}
            className="btn-green w-full py-3 text-lg"
          >
            غيّر كلمة المرور
          </button>
        </form>
      )}

      <div className="mt-5 border-t border-[var(--border)] pt-4">
        <p className="font-bold text-[var(--danger)]">حذف الحساب</p>
        <p className="mt-1 text-sm text-[var(--dim)]">
          يحذف حسابك وتقييماتك وسجل مبارياتك وألغازك نهائياً، وما فيه تراجع. مبارياتك
          السابقة تبقى عند خصومك بدون ربط بحسابك.
        </p>
        {confirmDelete ? (
          <form
            className="mt-3 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!deletePassword) {
                setError("ادخل كلمة مرورك لتأكيد الحذف.");
                return;
              }
              deleteAccount.mutate();
            }}
          >
            <label htmlFor="delete-password" className="block font-bold">
              كلمة المرور لتأكيد الحذف
            </label>
            <input
              id="delete-password"
              type="password"
              value={deletePassword}
              onChange={(e) => setDeletePassword(e.target.value)}
              autoComplete="current-password"
              dir="ltr"
              {...FIELDS.deleteAccount.password}
              className="glass-input w-full px-4 py-3 text-left font-semibold"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="submit"
                disabled={deleteAccount.isPending}
                className="btn-danger min-h-12 px-4 py-3"
              >
                نعم، احذف حسابي نهائياً
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="btn-card min-h-12 px-4 py-3 font-bold"
              >
                إلغاء، أبقِ حسابي
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="btn-card mt-3 px-5 py-2.5 font-bold"
          >
            حذف حسابي
          </button>
        )}
      </div>

      {confirmReset && (
        <ConfirmDialog
          title="تصفّر حسابك؟"
          body="ترجع تقييمات Elo إلى ١٠٠ وينمسح سجل مبارياتك وألغازك المحلولة نهائياً. حسابك واسمك يبقيان. ما فيه تراجع."
          confirmLabel="نعم، صفّر حسابي"
          pending={resetStats.isPending}
          onCancel={() => setConfirmReset(false)}
          onConfirm={() => resetStats.mutate()}
        />
      )}
    </section>
  );
}

/** بحث عن ملف لاعب عام بالاسم: يعرض الاسم والتقييمات والسجل فقط. */
export function PublicProfileLookup() {
  const [username, setUsername] = useState("");
  const [result, setResult] = useState<ApiResponse<typeof api, "getPublicProfile">["account"] | undefined>(undefined);
  const [error, setError] = useState("");
  const lookup = useMutation({
    mutationFn: () => api.getPublicProfile({ username: username.trim() }),
    onSuccess: ({ account }) => {
      setResult(account);
      setError("");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذر البحث."),
  });
  return (
    <section className="glass-panel p-5" aria-label="البحث عن لاعب">
      <h3 className="font-extrabold">🔎 ملف لاعب</h3>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (username.trim().length < 3) {
            setError("ادخل اسم المستخدم كاملاً.");
            return;
          }
          lookup.mutate();
        }}
      >
        <input
          aria-label="اسم المستخدم للبحث"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="اسم المستخدم"
          dir="ltr"
          {...FIELDS.getPublicProfile.username}
          className="glass-input min-w-0 flex-1 px-4 py-3 text-left font-semibold"
        />
        <button type="submit" disabled={lookup.isPending} className="btn-green px-6 py-3">
          ابحث
        </button>
      </form>
      <ErrorNote text={error} />
      {result === null && (
        <p role="status" className="mt-3 font-semibold text-[var(--dim)]">
          ما لقينا لاعباً بهذا الاسم.
        </p>
      )}
      {result && (
        <div className="mt-4">
          <p dir="ltr" className="text-right text-lg font-extrabold">
            {result.username}
          </p>
          <div className="mt-2 grid grid-cols-4 gap-2 text-center">
            {(
              [
                ["سريع", result.rapid],
                ["خاطف", result.blitz],
                ["طلقة", result.bullet],
                ["ألغاز", result.puzzleRating],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="glass-tile px-1 py-2.5">
                <p className="text-lg font-extrabold">{arNum(value)}</p>
                <p className="text-xs font-semibold text-[var(--dim)]">{label}</p>
              </div>
            ))}
          </div>
          <p className="mt-2 text-center text-sm font-semibold">
            {arNum(result.wins)} فوز · {arNum(result.losses)} خسارة · {arNum(result.draws)} تعادل
          </p>
        </div>
      )}
    </section>
  );
}
