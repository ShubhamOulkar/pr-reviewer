import { EventConfig, Handlers } from 'motia'
import { z } from 'zod'
import { getGeminiAIChatService } from 'service/gemini-service/gemini-service'
import { type Finding, type GenerateDraftWithGemini, generateDraftSchema , generateDraftJson} from 'service/schema/schema'
import { fetchDiffFromGitHub } from 'service/utils/fetchDiffGithub'

/**
 * Input schema for the Generator node
 */
const inputSchema = z.object({
  reviewId: z.string(),
  repository: z.string(),
  repositoryOwner: z.string(),
  pullRequestNumber: z.number(),
  commitSha: z.string(),
  branch: z.string()
})

export const config: EventConfig = {
  type: 'event',
  name: 'GenerateDraftReview',
  description: 'Generator Agent: Analyzes code diff and produces initial structured review with categorized findings',
  subscribes: ['code_review.requested'],
  emits: ['review.draft_generated'],
  virtualSubscribes: ['review.pipeline.start'],
  flows:['code-review-pipeline'],
  input: inputSchema
}

export const handler: Handlers['GenerateDraftReview'] = async (input, { emit, logger, state, streams }) => {
  const { reviewId, repository, repositoryOwner, pullRequestNumber, commitSha } = input
  const startTime = Date.now()

  logger.info('Generator Agent starting analysis', { reviewId, repository })

  try {
    // Update progress stream
    await streams.reviewProgress.set(reviewId, reviewId, {
      id: reviewId,
      reviewId,
      stage: 'generating_draft',
      message: 'Generator Agent analyzing code diff for bugs, security issues, and improvements...',
      timestamp: new Date().toISOString(),
      metadata: {
        repository,
        pullRequest: typeof pullRequestNumber === 'number' ? pullRequestNumber : undefined,
        progress: 15,
        currentAgent: 'Generator (Gemini 2.5 flash lite)'
      }
    })

    // Fetch review context from state
    const reviewContext = await state.get<any>('reviews', reviewId)
    if (!reviewContext) {
      throw new Error(`Review context not found for ${reviewId}`)
    }

    // Fetch diff from GitHub if not already present
    let diff = reviewContext.diff
    if (!diff && reviewContext.diffUrl) {
      diff = await fetchDiffFromGitHub(reviewContext.diffUrl, logger)
    }

    if (!diff) {
      throw new Error('Unable to fetch diff for review')
    }

    // Call Gemini 2.5 flash lite for initial code review
    const draftReview = await generateDraftWithGemini(
      diff,
      reviewContext,
      logger
    )

    // Store draft review in state
    const draftData = {
      reviewId,
      generatedAt: new Date().toISOString(),
      model: 'gemini-2.5-flash-lite',
      findings: draftReview.findings,
      summary: draftReview.summary,
      overallScore: draftReview.overallScore,
      analysisMetrics: {
        linesAnalyzed: draftReview.linesAnalyzed,
        filesAnalyzed: draftReview.filesAnalyzed,
        processingTimeMs: Date.now() - startTime
      }
    }

    await state.set('drafts', reviewId, draftData)

    // Update review state
    await state.set('reviews', reviewId, {
      ...reviewContext,
      status: 'draft_generated',
      stages: {
        ...reviewContext.stages,
        draft_generated: { timestamp: new Date().toISOString() }
      }
    })

    // Update progress stream
    await streams.reviewProgress.set(reviewId, reviewId, {
      id: reviewId,
      reviewId,
      stage: 'draft_generated',
      message: `Draft review complete. Found ${draftReview.findings.length} issues across ${draftReview.filesAnalyzed} files.`,
      timestamp: new Date().toISOString(),
      metadata: {
        repository,
        pullRequest: pullRequestNumber,
        progress: 35,
        currentAgent: 'Generator (Gemini 2.5 flash lite)',
        findings: draftReview.findings.length,
        score: draftReview.overallScore
      }
    })

    logger.info('Generator Agent completed', {
      reviewId,
      findingsCount: draftReview.findings.length,
      processingTimeMs: Date.now() - startTime
    })

    // Emit event to trigger Critic
    await emit({
      topic: 'review.draft_generated',
      data: {
        reviewId,
        repository,
        repositoryOwner,
        pullRequestNumber,
        commitSha,
        findingsCount: draftReview.findings.length
      }
    })

  } catch (error) {
    logger.error('Generator Agent failed', { reviewId, error: String(error) })

    await streams.reviewProgress.set(reviewId, reviewId, {
      id: reviewId,
      reviewId,
      stage: 'failed',
      message: `Generator Agent error: ${String(error)}`,
      timestamp: new Date().toISOString(),
      metadata: {
        repository,
        currentAgent: 'Generator'
      }
    })

    throw error
  }
}

/**
 * Generate draft review using Gemini 2.5 flash lite
 */
async function generateDraftWithGemini(
  diff: string,
  context: any,
  logger: any
): Promise<GenerateDraftWithGemini> {
  const systemPrompt = `You are an expert code reviewer with deep knowledge of software engineering best practices, security vulnerabilities, performance optimization, and maintainability patterns.

Your task is to analyze the provided code diff and generate a comprehensive, structured review. For each finding:
1. Categorize it (bug, security, performance, style, maintainability, test-coverage)
2. Assign severity (critical, high, medium, low, info)
3. Provide specific file and line references
4. Explain the issue and why it matters
5. Suggest a concrete fix when possible

Focus on:
- Security vulnerabilities (injection, XSS, authentication issues, data exposure)
- Bugs and logic errors
- Performance issues (N+1 queries, memory leaks, inefficient algorithms)
- Code style and consistency
- Maintainability concerns (complexity, coupling, unclear code)
- Missing test coverage for critical paths

Be specific and actionable. Reference exact line numbers and provide code snippets for suggested fixes.`

  const userPrompt = `Please review the following code diff from repository "${context.repository}" (branch: ${context.branch}).

Pull Request: ${context.title || 'N/A'}
Description: ${context.description || 'N/A'}

DIFF:
\`\`\`diff
${diff}
\`\`\`
`

  try {
    const ai = getGeminiAIChatService();
    const data = await ai.generateWithContext(userPrompt, systemPrompt, 0.3, 12288, generateDraftJson);
    const parsed = JSON.parse(data);
    const validate = generateDraftSchema.parse(parsed);

    // Add unique IDs if missing
    validate.findings = validate.findings.map((f: Finding, idx: number) => ({
      ...f,
      id: f.id || `finding-${idx + 1}`
    }))

    return validate
  } catch (error) {
    if (error instanceof z.ZodError) {
      logger.error('Generator Agent failed Zod validation', {
        reviewId: context.reviewId,
        error: error.message,
      });
    }
    logger.error('Failed to generate draft with Gemini', { error: String(error) })

    // Return empty review on API failure (allows pipeline to continue with mock data in dev)
    if (process.env.NODE_ENV === 'development') {
      return {
        summary: 'Mock review - Gemini API unavailable',
        overallScore: 75,
        findings: [],
        linesAnalyzed: 0,
        filesAnalyzed: 0
      }
    }

    throw error
  }
}

