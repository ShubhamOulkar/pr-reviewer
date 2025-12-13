/**
 * Fetch diff from GitHub API
 */
export async function fetchDiffFromGitHub(diffUrl: string, logger: any): Promise<string> {
  try {
    const response = await fetch(diffUrl, {
      headers: {
        'Accept': 'application/vnd.github.v3.diff',
        'Authorization': `Bearer ${process.env.GITHUB_TOKEN}`,
        'User-Agent': 'Motia-Code-Review-Bot'
      }
    })

    if (!response.ok) {
      throw new Error(`GitHub API error: ${response.status}`)
    }

    return await response.text()
  } catch (error) {
    logger.error('Failed to fetch diff from GitHub', { diffUrl, error: String(error) })
    throw error
  }
}
