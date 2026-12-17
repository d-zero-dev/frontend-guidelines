#!/usr/bin/env node

/**
 * Wait until a pull request is merged, following it through the merge queue.
 *
 * Usage:
 *   node .claude/skills/merged/scripts/wait-merged.mjs <pr-number-or-url>
 *
 * The script waits 30 seconds, then reads the PR every 30 seconds and prints
 * a line whenever what it sees changes. It ends with one of these exit codes:
 *
 * - 0: merged. The last line is `PR #<n>: merged into <base> at <time> JST`
 * - 1: an error (a bad argument, a failed `gh` call). The last line starts
 *   with `error:`
 * - 2: closed without a merge
 * - 3: open, but neither in the merge queue nor set to merge automatically:
 *   the queue removed it (its checks on the merge result failed, or the
 *   merge result conflicts), or it was never queued. Seen on two looks
 *   10 seconds apart, because the queue entry can disappear just before the
 *   PR turns merged
 * - 4: still waiting after 60 minutes
 *
 * Run it in the background and wait for the exit: polling it from the
 * conversation would fill the context with identical status lines.
 *
 * WHY the first look is 30 seconds after the start: the maintainer says the
 * PR is merged when they press the merge button, which on a branch with a
 * merge queue only queues it, and the queue entry reaches the API a little
 * later. Read at once, a queued PR looks like an open PR outside the queue,
 * which is exit 3.
 *
 * WHY an open PR with auto-merge set counts as waiting: on a branch without
 * a merge queue, `gh pr merge --auto` merges the PR when its checks pass,
 * without ever putting it in a queue.
 */

import { execFileSync } from 'node:child_process';

const FIRST_LOOK_MS = 30_000;
const INTERVAL_MS = 30_000;
const RECHECK_MS = 10_000;
const TIMEOUT_MS = 60 * 60_000;

const QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      state
      mergedAt
      baseRefName
      isInMergeQueue
      mergeQueueEntry { state position }
      autoMergeRequest { enabledAt }
    }
  }
}`;

/**
 * Print one line to stdout. The output is the interface of this script, so it
 * does not go through console.
 * @param {string} line
 */
function print(line) {
	process.stdout.write(`${line}\n`);
}

const args = process.argv.slice(2);

try {
	if (args.length !== 1) {
		throw new Error(
			'usage: wait-merged.mjs <pr-number-or-url> (no other arguments are accepted)',
		);
	}
	process.exitCode = await wait(prNumberOf(args[0]));
} catch (error) {
	print(`error: ${error instanceof Error ? error.message : String(error)}`);
	process.exitCode = 1;
}

/**
 * @param {string} prNumber
 * @returns {Promise<number>} the exit code
 */
async function wait(prNumber) {
	const repo = JSON.parse(gh(['repo', 'view', '--json', 'owner,name']));
	const startedAt = Date.now();
	print(`PR #${prNumber}: first look in ${FIRST_LOOK_MS / 1000} seconds`);
	await sleep(FIRST_LOOK_MS);
	let previous = '';
	let sawNothing = false;
	for (;;) {
		const pr = fetchPr(repo.owner.login, repo.name, prNumber);
		if (pr.state === 'MERGED') {
			print(`PR #${prNumber}: merged into ${pr.baseRefName} at ${jst(pr.mergedAt)}`);
			return 0;
		}
		if (pr.state === 'CLOSED') {
			print(`PR #${prNumber}: closed without a merge`);
			return 2;
		}
		const now = describe(pr);
		// When the queue merges the PR, the queue entry can disappear before the
		// state turns MERGED, so one look that sees nothing is not enough
		if (now === null && !sawNothing) {
			sawNothing = true;
			await sleep(RECHECK_MS);
			continue;
		}
		sawNothing = false;
		if (now === null) {
			print(
				`PR #${prNumber}: open, but not in the merge queue and not set to merge automatically (removed from the queue, or never queued). See \`gh pr checks ${prNumber}\``,
			);
			return 3;
		}
		if (now !== previous) {
			print(`PR #${prNumber}: ${now}`);
			previous = now;
		}
		if (Date.now() - startedAt >= TIMEOUT_MS) {
			print(`PR #${prNumber}: still waiting after ${TIMEOUT_MS / 60_000} minutes`);
			return 4;
		}
		await sleep(INTERVAL_MS);
	}
}

/**
 * @param {{ isInMergeQueue: boolean, mergeQueueEntry: { state: string, position: number } | null, autoMergeRequest: unknown }} pr
 * @returns {string | null} what the PR waits for, or null when it waits for nothing
 */
function describe(pr) {
	if (pr.isInMergeQueue && pr.mergeQueueEntry) {
		return `in the merge queue, position ${pr.mergeQueueEntry.position}, ${pr.mergeQueueEntry.state}`;
	}
	if (pr.isInMergeQueue) {
		return 'in the merge queue';
	}
	if (pr.autoMergeRequest) {
		return 'set to merge automatically when its checks pass';
	}
	return null;
}

/**
 * @param {string} owner
 * @param {string} name
 * @param {string} prNumber
 */
function fetchPr(owner, name, prNumber) {
	const json = gh([
		'api',
		'graphql',
		'-f',
		`query=${QUERY}`,
		'-f',
		`owner=${owner}`,
		'-f',
		`name=${name}`,
		'-F',
		`number=${prNumber}`,
	]);
	const pr = JSON.parse(json).data?.repository?.pullRequest;
	if (!pr) {
		throw new Error(`PR #${prNumber} was not found in ${owner}/${name}`);
	}
	return pr;
}

/**
 * @param {string | undefined} prArg
 */
function prNumberOf(prArg) {
	const match = (prArg ?? '')
		.trim()
		.match(/^(?:https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/)?(\d+)\/?$/);
	if (!match) {
		throw new Error(`"${prArg}" is not a PR number or a PR URL`);
	}
	// URL の PR が別のリポジトリなら止める。以降の gh は今のリポジトリに対して動き、同じ番号の別の PR を扱ってしまう
	if (match[1] !== undefined) {
		const current = JSON.parse(
			gh(['repo', 'view', '--json', 'nameWithOwner']),
		).nameWithOwner;
		if (match[1].toLowerCase() !== String(current).toLowerCase()) {
			throw new Error(`"${prArg}" is a PR of ${match[1]}, not of ${current}`);
		}
	}
	return match[2];
}

/**
 * @param {string[]} ghArgs
 */
function gh(ghArgs) {
	try {
		return execFileSync('gh', ghArgs, {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
		});
	} catch (error) {
		const stderr =
			error && typeof error === 'object' && 'stderr' in error
				? String(error.stderr).trim()
				: '';
		throw new Error(
			`gh ${ghArgs.slice(0, 2).join(' ')} failed${stderr ? `: ${stderr.split('\n')[0]}` : ''}`,
		);
	}
}

/**
 * @param {string} iso
 */
function jst(iso) {
	const date = new Date(new Date(iso).getTime() + 9 * 60 * 60_000);
	return `${date.toISOString().slice(0, 16).replace('T', ' ')} JST`;
}

/**
 * @param {number} ms
 */
function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
