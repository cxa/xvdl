import assert from "node:assert/strict";
import test from "node:test";
import { intelRetryTag } from "../tools/release-fallback.mjs";

// GitHub reported a failed workflow but a cancelled job for the v261228.0 queue timeout.
const run = { id: 123, run_attempt: 2, event: "push", conclusion: "failure", head_branch: "v261228.0" };
const job = {
  id: 456, name: "Build, notarize, and publish", labels: ["macos-15"],
  conclusion: "cancelled", runner_id: 0, runner_name: "", steps: []
};
const timeout = {
  annotation_level: "failure",
  message: "The job was not acquired by Runner of type hosted even after multiple attempts"
};

function retry({ workflow = {}, build = {}, annotations = [timeout] } = {}) {
  return intelRetryTag({ ...run, ...workflow }, (path) => {
    if (path === "actions/runs/123/attempts/2/jobs") return { jobs: [{ ...job, ...build }] };
    if (path === "check-runs/456/annotations") return annotations;
    assert.fail(`Unexpected API request: ${path}`);
  });
}

test("only a confirmed ARM queue timeout retries the original release tag", () => {
  assert.equal(retry(), "v261228.0");
  assert.equal(retry({ annotations: [] }), null);
  assert.equal(retry({ annotations: [{ ...timeout, annotation_level: "notice" }] }), null);
  assert.equal(retry({ annotations: [{ ...timeout, message: "The operation was canceled." }] }), null);
  assert.equal(retry({ build: { labels: ["macos-15-intel"] } }), null);
  assert.equal(retry({ build: { name: "Other job" } }), null);
});

test("never retry cancelled runs or jobs that reached a runner", () => {
  for (const conclusion of ["cancelled", "success"]) {
    assert.equal(retry({ workflow: { conclusion } }), null);
  }
  assert.equal(retry({ build: { runner_id: 42 } }), null);
  assert.equal(retry({ build: { runner_name: "Hosted Agent" } }), null);
  assert.equal(retry({ build: { conclusion: "failure", steps: [{ name: "Notarize and staple" }] } }), null);
});

test("manual runs use the requested tag, never the dispatch branch or unvalidated text", () => {
  const manual = { event: "workflow_dispatch", head_branch: "main" };
  assert.equal(retry({ workflow: { ...manual, display_title: "Release v261229.1" } }), "v261229.1");
  for (const display_title of ["Release main", "Release v1.0", "Release v261229.1\ntag=other"]) {
    assert.equal(retry({ workflow: { ...manual, display_title } }), null);
  }
  assert.equal(retry({ workflow: { event: "pull_request" } }), null);
  assert.equal(retry({ workflow: { head_branch: "main" } }), null);
});
