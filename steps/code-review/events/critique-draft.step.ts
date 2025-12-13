import { EventConfig, Handlers } from 'motia'
import { z } from 'zod'
import { type Critique, critiqueJson, critiqueSchema } from 'service/schema/schema'
import { getGeminiAIChatService } from 'service/gemini-service/gemini-service'
import { fetchDiffFromGitHub } from 'service/utils/fetchDiffGithub'

/**
 * Input schema for the Critic node
 */
const inputSchema = z.object({
  reviewId: z.string(),
  repository: z.string(),
  repositoryOwner: z.string(),
  pullRequestNumber: z.number(),
  commitSha: z.string(),
  findingsCount: z.number()
})

export const config: EventConfig = {
  type: 'event',
  name: 'CritiqueDraftReview',
  description: 'Critic Agent: Meta-analyzes the draft review for accuracy, completeness, and actionability',
  subscribes: ['review.draft_generated'],
  flows:['code-review-pipeline'],
  emits: ['review.critique_completed'],
  input: inputSchema
}

export const handler: Handlers['CritiqueDraftReview'] = async (input, { emit, logger, state, streams }) => {
  const { reviewId, repository, repositoryOwner, pullRequestNumber, commitSha } = input
  const startTime = Date.now()

  logger.info('Critic Agent starting meta-analysis', { reviewId, repository })

  try {
    // Update progress stream
    await streams.reviewProgress.set(reviewId, reviewId, {
      id: reviewId,
      reviewId,
      stage: 'critiquing',
      message: 'Critic Agent validating findings for accuracy, completeness, and actionability...',
      timestamp: new Date().toISOString(),
      metadata: {
        repository,
        pullRequest: typeof pullRequestNumber === 'number' ? pullRequestNumber : undefined,
        progress: 50,
        currentAgent: 'Critic (Gemini 2.5 flash lite)'
      }
    })

    // Fetch review context and draft from state
    const reviewContext = await state.get<any>('reviews', reviewId)
    const draftReview = await state.get<any>('drafts', reviewId)

    if (!reviewContext || !draftReview) {
      throw new Error(`Review or draft not found for ${reviewId}`)
    }

    // Fetch original diff for context
    let diff = reviewContext.diff
    if (!diff && reviewContext.diffUrl) {
      diff = await fetchDiffFromGitHub(reviewContext.diffUrl, logger)
    }

    // Call Gemini 2.5 flash lite for critique
    const critique = await generateCritiqueWithGemini(
      draftReview,
      diff,
      reviewContext,
      logger
    )

    // Store critique in state
    const critiqueData = {
      ...critique,
      reviewId,
      critiquedAt: new Date().toISOString(),
      model: 'Gemini-2.5-flash-lite',
      analysisMetrics: {
        findingsReviewed: draftReview.findings.length,
        issuesIdentified: critique.missedIssues.length,
        processingTimeMs: Date.now() - startTime
      }
    }

    await state.set('critiques', reviewId, critiqueData)

    // Update review state
    await state.set('reviews', reviewId, {
      ...reviewContext,
      status: 'critique_completed',
      stages: {
        ...reviewContext.stages,
        critique_completed: { timestamp: new Date().toISOString() }
      }
    })

    // Calculate summary metrics
    const accurateFindings = critique.findingCritiques.filter(c => c.isAccurate).length
    const removedFindings = critique.findingCritiques.filter(c => c.shouldRemove).length

    // Update progress stream
    await streams.reviewProgress.set(reviewId, reviewId, {
      id: reviewId,
      reviewId,
      stage: 'critique_completed',
      message: `Critique complete. ${accurateFindings}/${draftReview.findings.length} findings validated, ${critique.missedIssues.length} additional issues identified.`,
      timestamp: new Date().toISOString(),
      metadata: {
        repository,
        pullRequest: typeof pullRequestNumber === 'number' ? pullRequestNumber : undefined,
        progress: 65,
        currentAgent: 'Critic (Gemini 2.5 flash lite)',
        findings: accurateFindings
      }
    })

    logger.info('Critic Agent completed', {
      reviewId,
      qualityScore: critique.overallQualityScore,
      accurateFindings,
      removedFindings,
      missedIssues: critique.missedIssues.length,
      processingTimeMs: Date.now() - startTime
    })

    // Emit event to trigger Refiner
    await emit({
      topic: 'review.critique_completed',
      data: {
        reviewId,
        repository,
        repositoryOwner,
        pullRequestNumber,
        commitSha,
        qualityScore: critique.overallQualityScore
      }
    })

  } catch (error) {
    logger.error('Critic Agent failed', { reviewId, error: String(error) })

    await streams.reviewProgress.set(reviewId, reviewId, {
      id: reviewId,
      reviewId,
      stage: 'failed',
      message: `Critic Agent error: ${String(error)}`,
      timestamp: new Date().toISOString(),
      metadata: {
        repository,
        currentAgent: 'Critic'
      }
    })

    throw error
  }
}

/**
 * Generate critique using Gemini 2.5 flash lite
 */
async function generateCritiqueWithGemini(
  draftReview: any,
  diff: string,
  context: any,
  logger: any
): Promise<Critique> {
  const systemPrompt = `You are a senior code review auditor specializing in meta-analysis of AI-generated code reviews.

Your task is to critically evaluate a draft code review and provide detailed feedback on:

1. **Accuracy**: Are the identified issues real problems? Are there false positives?
2. **Completeness**: Did the review miss any important issues? Consider:
   - Security vulnerabilities (authentication, authorization, injection, data exposure)
   - Edge cases and error handling
   - Test coverage gaps
   - Performance implications
   - Breaking changes
3. **Actionability**: Are the suggestions specific and implementable?
4. **Priority**: Are severity levels appropriate? Should any be changed?

Be thorough but fair. Consider the context of the changes when evaluating findings.`

  const userPrompt = `Please critique the following draft code review.

ORIGINAL CODE DIFF:
\`\`\`diff
${diff}
\`\`\`

DRAFT REVIEW TO CRITIQUE:
\`\`\`json
${JSON.stringify(draftReview, null, 2)}
\`\`\`

Context:
- Repository: ${context.repository}
- Branch: ${context.branch}
- PR Title: ${context.title || 'N/A'}
`

  try {
    const ai = getGeminiAIChatService();
    const data = await ai.generateWithContext(userPrompt, systemPrompt, 0.2, 12288, critiqueJson)
    const parsed = JSON.parse(data);
    const validate = critiqueSchema.parse(parsed);
    return validate
  } catch (error) {
    if (error instanceof z.ZodError) {
      logger.error('Critique Agent failed Zod validation', {
        reviewId: context.reviewId,
        error: error.message,
      });
    }
    logger.error('Failed to generate critique with Gemini', { error: String(error) })

    // Return passthrough critique on API failure in development
    if (process.env.NODE_ENV === 'development') {
      return {
        reviewId: draftReview.reviewId,
        overallQualityScore: 80,
        completenessScore: 75,
        actionabilityScore: 85,
        findingCritiques: draftReview.findings.map((f: any) => ({
          findingId: f.id,
          isAccurate: true,
          accuracyScore: 85,
          feedback: 'Mock critique - Gemini unavailable',
          shouldRemove: false
        })),
        missedIssues: [],
        generalFeedback: 'Mock critique generated due to API unavailability'
      }
    }

    throw error
  }
}

