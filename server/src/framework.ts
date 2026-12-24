// إطار إجراءات صغير خاص بالمشروع: كل إجراء له مخطط طلب واستجابة (zod)
// ومعالج يستقبل سياقاً فيه قاعدة البيانات. الخادم في index.ts يتحقق من
// الطلب والاستجابة بهذه المخططات، والعميل يستنتج الأنواع منها مباشرة.

import { z } from "zod";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "./schema";

export { z };

export type Db = BunSQLiteDatabase<typeof schema>;

export interface Ctx {
  db: Db;
}

export interface ActionDef<ReqSchema extends z.ZodType, ResSchema extends z.ZodType> {
  description: string;
  request: ReqSchema;
  response: ResSchema;
  handler: (ctx: Ctx, args: z.infer<ReqSchema>) => Promise<z.infer<ResSchema>>;
}

export function defineAction<ReqSchema extends z.ZodType, ResSchema extends z.ZodType>(
  def: ActionDef<ReqSchema, ResSchema>,
): ActionDef<ReqSchema, ResSchema> {
  return def;
}

export type ActionsModule = Record<string, ActionDef<z.ZodType, z.ZodType>>;
