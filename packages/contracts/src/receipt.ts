// SPDX-License-Identifier: MIT
import { z } from "zod";

// The public receipt format, licensed MIT (../LICENSE-MIT) so other tools can
// embed it, as ADR 0006 records. It imports nothing from the AGPL core.
export const ShipReceipt = z.strictObject({
  version: z.literal(1),
  // "live" only when Tend observed the release's commit, or the commit its merge made, on the owner's live release URL (ADR 0005).
  environment: z.enum(["sample", "live"]),
  title: z.string().min(1).max(512),
  commit: z.string().regex(/^[a-f0-9]{40}$/),
  // The commit the live release served, when that was the merge of the approved commit above.
  merged: z.string().regex(/^[a-f0-9]{40}$/).optional(),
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

const Commit = z.string().regex(/^[a-f0-9]{40}$/);
/** What one installed copy of a product keeps beside itself: the commit it was built from and when it was put there. */
export const InstallReceipt = z.strictObject({
  version: z.literal(1),
  product: z.string().min(1).max(200),
  commit: Commit,
  installedAt: z.iso.datetime(),
});
export type InstallReceipt = z.infer<typeof InstallReceipt>;
/** A maker's call to every copy built from one commit. condition is what must be true once a copy runs fixedBy. */
export const Recall = z.strictObject({
  version: z.literal(1),
  id: z.uuid(),
  commit: Commit,
  fixedBy: Commit,
  reason: z.string().min(1).max(500),
  condition: z.string().min(1).max(500),
  at: z.iso.datetime(),
});
export type Recall = z.infer<typeof Recall>;
/** What a copy sends its maker: its receipt and, when its owner declines a recall, why. */
export const InstallReport = z.strictObject({
  receipt: InstallReceipt,
  refuse: z.strictObject({ recall: z.uuid(), reason: z.string().trim().min(1).max(500) }).optional(),
});
export type InstallReport = z.infer<typeof InstallReport>;
/** The maker's answer to a report: the recall of the commit that copy runs, or null, whatever else is recalled. */
export const InstallAnswer = z.strictObject({ recall: Recall.nullable() });
export type InstallAnswer = z.infer<typeof InstallAnswer>;
