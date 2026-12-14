import type { Db, Queryable } from "../db/db.js";

export type { Db, Queryable };

export type Channel = "mcp" | "rest" | "job" | "seed";

export interface Ctx {
  channel: Channel;
  now?: Date;
}

export function agora(ctx: Ctx): Date {
  return ctx.now ?? new Date();
}
