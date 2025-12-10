import { z } from "zod"
/**
 * Schema for individual code findings
 */
const findingSchema = z.object({
    id: z.string(),
    category: z.enum(['bug', 'security', 'performance', 'style', 'maintainability', 'test-coverage']),
    severity: z.enum(['critical', 'high', 'medium', 'low', 'info']),
    title: z.string(),
    description: z.string(),
    file: z.string(),
    lineStart: z.number(),
    lineEnd: z.number().optional(),
    codeSnippet: z.string().optional(),
    suggestedFix: z.string().optional(),
    reasoning: z.string()
})

export type Finding = z.infer<typeof findingSchema>

export const generateDraftSchema = z.object({
    findings: z.array(findingSchema),
    summary: z.string(),
    overallScore: z.number(),
    linesAnalyzed: z.number(),
    filesAnalyzed: z.number(),
})

export type GenerateDraftWithGemini = z.infer<typeof generateDraftSchema>
export const generateDraftJson = z.toJSONSchema(generateDraftSchema)


/**
 * Schema for critique feedback on individual findings
 */
const findingCritiqueSchema = z.object({
  findingId: z.string(),
  isAccurate: z.boolean(),
  accuracyScore: z.number().min(0).max(100),
  feedback: z.string(),
  suggestedEdits: z.string().optional(),
  shouldRemove: z.boolean(),
  missedContext: z.string().optional()
})

/**
 * Schema for overall critique
 */
export const critiqueSchema = z.object({
  reviewId: z.string(),
  overallQualityScore: z.number().min(0).max(100),
  completenessScore: z.number().min(0).max(100),
  actionabilityScore: z.number().min(0).max(100),
  findingCritiques: z.array(findingCritiqueSchema),
  missedIssues: z.array(z.object({
    category: z.string(),
    description: z.string(),
    severity: z.string(),
    file: z.string().optional(),
    lineHint: z.string().optional()
  })),
  generalFeedback: z.string(),
  suggestedPriorityReordering: z.array(z.string()).optional()
})

export type Critique = z.infer<typeof critiqueSchema>
export const critiqueJson = z.toJSONSchema(critiqueSchema);

/**
 * Schema for refined findings
 */
const refinedFindingSchema = z.object({
  id: z.string(),
  category: z.enum(['bug', 'security', 'performance', 'style', 'maintainability', 'test-coverage']),
  severity: z.enum(['critical', 'high', 'medium', 'low', 'info']),
  priority: z.number(),
  title: z.string(),
  description: z.string(),
  file: z.string(),
  lineStart: z.number(),
  lineEnd: z.number().optional(),
  codeSnippet: z.string().optional(),
  suggestedFix: z.string(),
  testAssertion: z.string().optional(),
  explanation: z.string(),
  impact: z.string(),
  effortEstimate: z.enum(['trivial', 'easy', 'moderate', 'complex']),
  relatedFindings: z.array(z.string()).optional()
})

/**
 * Schema for refined review
 */
export const refinedReviewSchema = z.object({
  reviewId: z.string(),
  summary: z.string(),
  overallScore: z.number(),
  recommendation: z.enum(['approve', 'request_changes', 'comment']),
  findings: z.array(refinedFindingSchema),
  highlights: z.object({
    critical: z.number(),
    high: z.number(),
    medium: z.number(),
    low: z.number(),
    info: z.number()
  }),
  categories: z.object({
    bugs: z.number(),
    security: z.number(),
    performance: z.number(),
    style: z.number(),
    maintainability: z.number(),
    testCoverage: z.number()
  }),
  executiveSummary: z.string(),
  positiveAspects: z.array(z.string()),
  areasForImprovement: z.array(z.string())
})

export type RefinedFinding = z.infer<typeof refinedFindingSchema>
export type RefinedReview = z.infer<typeof refinedReviewSchema>
export const refinedJson = z.toJSONSchema(refinedReviewSchema)