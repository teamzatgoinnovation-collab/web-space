import assert from "node:assert/strict";
import { test } from "node:test";
import { waitForJob } from "../lib/site-jobs.ts";

const reply = (body: unknown) => (async () => new Response(JSON.stringify(body))) as typeof fetch;
const sequence = (...bodies: unknown[]) => {
  let i = 0;
  return (async () => new Response(JSON.stringify(bodies[Math.min(i++, bodies.length - 1)]))) as typeof fetch;
};
const job = (status: string, error?: string) => ({ ok: true, job: { status, error } });
const fast = { intervalMs: 0 };

test("waits through queued and running until the job succeeds", async () => {
  await waitForJob("J1", { ...fast, fetch: sequence(job("queued"), job("running"), job("succeeded")) });
});

test("a failed or cancelled job throws with the customer-safe message", async () => {
  await assert.rejects(waitForJob("J1", { ...fast, fetch: reply(job("failed", "Something went wrong")) }), /Something went wrong/);
  await assert.rejects(waitForJob("J1", { ...fast, fetch: reply(job("cancelled")) }), /did not finish/);
});

test("a few bad polls are tolerated, a persistent error is not", async () => {
  await waitForJob("J1", { ...fast, fetch: sequence({ ok: false }, { ok: false }, job("succeeded")) });
  await assert.rejects(waitForJob("J1", { ...fast, fetch: reply({ ok: false, error: "Not signed in." }) }), /Not signed in/);
});

test("gives up with a still-running message instead of polling forever", async () => {
  await assert.rejects(waitForJob("J1", { ...fast, maxPolls: 3, fetch: reply(job("running")) }), /still running/);
});
