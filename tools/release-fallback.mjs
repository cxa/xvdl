import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function intelRetryTag(run, api) {
  if (!["failure", "timed_out"].includes(run.conclusion)) return null;
  // Manual releases run on a branch. Their requested tag is in release.yml's run-name.
  const tag = run.event === "push" ? run.head_branch
    : run.event === "workflow_dispatch" ? run.display_title?.match(/^Release (v\d{6}\.\d+)$/)?.[1]
    : null;
  if (!/^v\d{6}\.\d+$/.test(tag || "")) return null;

  // A rerun has the same run ID but a different set of jobs and annotations.
  const { jobs } = api(`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`);
  const job = jobs.find((item) => item.name === "Build, notarize, and publish" && item.labels.includes("macos-15"));
  if (!job || !["cancelled", "failure", "timed_out"].includes(job.conclusion) ||
      job.runner_id || job.runner_name || job.steps.length) {
    return null;
  }

  const annotations = api(`check-runs/${job.id}/annotations`);
  const timedOut = annotations.some((entry) => entry.annotation_level === "failure" &&
    /job was not acquired by runner of type hosted/i.test(entry.message));
  return timedOut ? tag : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GITHUB_OUTPUT } = process.env;
  const { workflow_run: run } = JSON.parse(readFileSync(GITHUB_EVENT_PATH, "utf8"));
  const tag = intelRetryTag(run, (path) =>
    JSON.parse(execFileSync("gh", ["api", `repos/${GITHUB_REPOSITORY}/${path}`])));
  if (tag) {
    console.log(`ARM runner queue timed out. Retrying ${tag} on Intel.`);
    appendFileSync(GITHUB_OUTPUT, `tag=${tag}\n`);
  } else {
    console.log("No ARM runner queue timeout detected. Skipping the Intel retry.");
  }
}
