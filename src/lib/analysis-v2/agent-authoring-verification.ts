import { z } from "zod";
const sha = z.string().regex(/^[a-f0-9]{64}$/);
export const authoringVerificationSchema = z.object({ schemaVersion: z.literal("AgentAuthoringVerification@1"), requestSha256: sha, generatorSha256: sha, contractSha256: sha, configurationSha256: sha }).strict();
export type AuthoringVerification = z.infer<typeof authoringVerificationSchema>;
