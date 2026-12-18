// SPDX-License-Identifier: MIT
import { z } from "zod";

// The public receipt format, licensed MIT (../LICENSE-MIT) so other tools can
// embed it, as ADR 0006 records. It imports nothing from the AGPL core.
export const ShipReceipt = z.strictObject({
  version: z.literal(1),
  // "live" only when Tend observed the release's commit on the owner's live release URL (ADR 0005).
  environment: z.enum(["sample", "live"]),
  title: z.string().min(1).max(512),
  commit: z.string().regex(/^[a-f0-9]{40}$/),
  checks: z.array(z.strictObject({ name: z.string().max(200), passed: z.boolean() })).max(20),
  release: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  health: z.strictObject({ status: z.number().int(), observedAt: z.iso.datetime() }),
  post: z.strictObject({ url: z.url(), publishedAt: z.iso.datetime() }),
  // null means not measured, never zero.
  visits: z.strictObject({ count: z.number().int().nonnegative().nullable(), windowEnds: z.iso.datetime() }),
  nextTask: z.strictObject({ title: z.string().max(500) }).nullable(),
  publishedAt: z.iso.datetime(),
});
export type ShipReceipt = z.infer<typeof ShipReceipt>;
