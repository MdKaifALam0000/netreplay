import { z } from 'zod';
import { TargetConfigDetailsSchema, FaultSchema } from './profile.js';
import { ConfigSnapshotSchema } from './run.js';
import { validateTargetPath } from '../services/target-validator.js';

export const ScenarioCategoryEnum = z.enum([
  'latency',
  'jitter',
  'packet_loss',
  'bandwidth',
  'timeout',
  'reset',
  'compound',
  'minimization',
]);

export type ScenarioCategory = z.infer<typeof ScenarioCategoryEnum>;

export const ScenarioParameterSpecSchema = z.object({
  name: z.string(),
  label: z.string(),
  type: z.enum(['number', 'string', 'boolean']),
  min: z.number().optional(),
  max: z.number().optional(),
  default: z.union([z.number(), z.string(), z.boolean()]),
  unit: z.string().optional(),
  description: z.string(),
});

export type ScenarioParameterSpec = z.infer<typeof ScenarioParameterSpecSchema>;

export const ScenarioDefinitionSchema = z.object({
  id: z.string().min(1).regex(/^[a-z0-9_-]+$/),
  name: z.string().min(1).max(100),
  description: z.string().min(1),
  category: ScenarioCategoryEnum,
  version: z.string().min(1).default('1.0.0'),
  isBuiltIn: z.boolean().default(true),
  engine: z.string().default('toxiproxy'),
  requiredCapabilities: z.array(z.string()).default([]),
  target: TargetConfigDetailsSchema,
  faults: z.array(FaultSchema),
  requestCount: z.number().int().min(1).max(100).default(10),
  requestTimeoutMs: z.number().int().min(100).max(30000).default(5000),
  maxDurationMs: z.number().int().min(1000).max(120000).default(60000),
  expectedBehavior: z.string().min(1),
  suggestedProcedure: z.string().min(1),
  safetyConstraints: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  editableParameters: z.record(ScenarioParameterSpecSchema).default({}),
});

export type ScenarioDefinition = z.infer<typeof ScenarioDefinitionSchema>;

export const ScenarioOverridesSchema = z.object({
  latencyMs: z.number().int().min(0).max(30000).optional(),
  jitterMs: z.number().int().min(0).max(15000).optional(),
  rateKbps: z.number().int().min(1).max(1000000).optional(),
  requestCount: z.number().int().min(1).max(100).optional(),
  requestTimeoutMs: z.number().int().min(100).max(30000).optional(),
  targetPath: z.string().optional(),
}).strict().superRefine((val, ctx) => {
  if (val.targetPath !== undefined) {
    const result = validateTargetPath(val.targetPath);
    if (!result.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: result.error || 'Invalid target path',
        path: ['targetPath'],
      });
    }
  }
});

export type ScenarioOverrides = z.infer<typeof ScenarioOverridesSchema>;

export const ValidateScenarioBodySchema = z.object({
  overrides: ScenarioOverridesSchema.optional(),
});

export type ValidateScenarioBody = z.infer<typeof ValidateScenarioBodySchema>;

export const ExecuteScenarioBodySchema = z.object({
  overrides: ScenarioOverridesSchema.optional(),
});

export type ExecuteScenarioBody = z.infer<typeof ExecuteScenarioBodySchema>;

export const SaveScenarioAsProfileBodySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
  overrides: ScenarioOverridesSchema.optional(),
});

export type SaveScenarioAsProfileBody = z.infer<typeof SaveScenarioAsProfileBodySchema>;

export const ScenarioValidationResultSchema = z.object({
  scenarioId: z.string(),
  valid: z.boolean(),
  engine: z.string(),
  engineHealthy: z.boolean(),
  capabilitiesSupported: z.boolean(),
  missingCapabilities: z.array(z.string()),
  errors: z.array(z.string()),
  resolvedConfig: ConfigSnapshotSchema.optional(),
});

export type ScenarioValidationResult = z.infer<typeof ScenarioValidationResultSchema>;

export const ScenarioResponseSchema = ScenarioDefinitionSchema.extend({
  isAvailable: z.boolean(),
  engineStatus: z.enum(['healthy', 'degraded', 'unavailable']),
  availabilityReason: z.string().nullable().optional(),
});

export type ScenarioResponse = z.infer<typeof ScenarioResponseSchema>;

export const ListScenariosQuerySchema = z.object({
  category: ScenarioCategoryEnum.optional(),
  tag: z.string().optional(),
  engine: z.string().optional(),
});

export type ListScenariosQuery = z.infer<typeof ListScenariosQuerySchema>;
