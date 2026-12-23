import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const reviewVerifyItemSchema = z.object({
  agentId: z.string(),
  files: z.array(z.string()),
});

export type ReviewVerifyItem = z.infer<typeof reviewVerifyItemSchema>;

export const reviewVerifyResultSchema = z.object({
  agentId: z.string(),
  allClean: z.boolean(),
  dirtyFiles: z.array(z.string()),
  labelsCleared: z.boolean().optional(),
});

export type ReviewVerifyResult = z.infer<typeof reviewVerifyResultSchema>;

export const verifyPendingReviews = defineRpc({
  name: "review.verify",
  input: z.object({
    items: z.array(reviewVerifyItemSchema),
    clearCleanLabels: z.boolean().optional(),
  }),
  output: z.object({
    results: z.array(reviewVerifyResultSchema),
  }),
});
