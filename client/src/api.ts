// عميل إجراءات مكتوب الأنواع: الأنواع تأتي من مخططات الخادم نفسها
// (استيراد نوعي فقط، لا يصل كود الخادم إلى المتصفح)، والطلب POST واحد
// إلى /api/actions بصيغة { action, args }.

import type { z } from "zod";
import type { Actions } from "../../server/src/actions";

// تعمل على وحدة إجراءات الخادم (مخططات) وعلى عميل الواجهة (دوال) معاً
export type ApiRequest<A, K extends keyof A> =
  A[K] extends (args: infer P) => unknown
    ? P
    : A[K] extends { request: infer S }
      ? S extends z.ZodType
        ? z.infer<S>
        : never
      : never;
export type ApiResponse<A, K extends keyof A> =
  A[K] extends (...args: never[]) => Promise<infer R>
    ? R
    : A[K] extends { response: infer S }
      ? S extends z.ZodType
        ? z.infer<S>
        : never
      : never;

type ActionClient = {
  [K in keyof typeof Actions]: (args: ApiRequest<typeof Actions, K>) => Promise<ApiResponse<typeof Actions, K>>;
};

async function call(action: string, args: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch("/api/actions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, args: args ?? {} }),
    });
  } catch {
    throw new Error("تعذر الاتصال بالخادم، تأكد من اتصالك وحاول مرة ثانية.");
  }
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      data && typeof data === "object" && "error" in data && typeof data.error === "string"
        ? data.error
        : "حدث خطأ، حاول مرة ثانية.";
    throw new Error(message);
  }
  return data;
}

export const api = new Proxy({} as ActionClient, {
  get: (_target, prop) => (args: unknown) => call(String(prop), args),
});
