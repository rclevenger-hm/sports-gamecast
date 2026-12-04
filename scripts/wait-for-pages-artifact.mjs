import { setTimeout as delay } from 'node:timers/promises';

const artifactName = 'github-pages';
const maxAttempts = 6;
const pauseMs = 2_000;

async function main() {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID, GH_TOKEN, PAGES_ARTIFACT_ID } = process.env;
  if (!GITHUB_API_URL || !GITHUB_REPOSITORY || !/^\d+$/.test(GITHUB_RUN_ID ?? '') ||
      !GH_TOKEN || !/^\d+$/.test(PAGES_ARTIFACT_ID ?? '')) {
    throw new Error('Missing GitHub run context or artifact ID from the Pages upload.');
  }
  const url = new URL(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/artifacts`);
  url.searchParams.set('name', artifactName);
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const response = await fetch(url, {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${GH_TOKEN}` },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`GitHub artifact listing failed (HTTP ${response.status}).`);
    const { artifacts } = await response.json();
    if (!Array.isArray(artifacts)) throw new Error('GitHub returned an invalid artifact listing.');

    const named = artifacts.filter(artifact => artifact?.name === artifactName);
    if (named.length === 1 && String(named[0].id) === PAGES_ARTIFACT_ID && named[0].expired === false) {
      console.log(`Pages artifact ${PAGES_ARTIFACT_ID} is visible for run ${GITHUB_RUN_ID}.`);
      return;
    }
    if (attempt < maxAttempts) {
      console.log(`Pages artifact ${PAGES_ARTIFACT_ID} is not ready (check ${attempt}/${maxAttempts}); waiting.`);
      await delay(pauseMs);
    }
  }
  throw new Error(`Pages artifact ${PAGES_ARTIFACT_ID} was not uniquely visible and active after ${maxAttempts} checks; deployment was not started.`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
