import { z } from "zod";

export const createRunSchema = z.object({
  url: z.string().url().refine((value) => {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  }, "Only http and https URLs are supported"),
  description: z.string().trim().max(4000).optional(),
  maxSteps: z.number().int().min(1).max(80).default(50),
  maxScreens: z.number().int().min(1).max(30).default(8),
  agentMode: z.enum(["computer", "legacy"]).default("computer")
});
