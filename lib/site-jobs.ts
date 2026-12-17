/** Browser side: follow a Space deployment job (app install/uninstall, site update) to its end. */

type Options = { fetch?: typeof fetch; intervalMs?: number; maxPolls?: number };

const MAX_BAD_POLLS = 5;

export async function waitForJob(jobId: string, opts: Options = {}): Promise<void> {
  const doFetch = opts.fetch ?? fetch;
  const intervalMs = opts.intervalMs ?? 4000;
  // 30 minutes at the default interval.
  const maxPolls = opts.maxPolls ?? 450;
  let bad = 0;

  for (let i = 0; i < maxPolls; i++) {
    let data: { ok?: boolean; error?: string; job?: { status?: string; error?: string } };
    try {
      const res = await doFetch(`/api/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" });
      data = await res.json();
    } catch {
      data = { ok: false };
    }

    if (!data.ok || !data.job) {
      // A bench restart during an install makes a few polls fail; only give up if it persists.
      if (++bad >= MAX_BAD_POLLS) throw new Error(data.error || "Could not check progress. Reload the page to see the result.");
    } else {
      bad = 0;
      if (data.job.status === "succeeded") return;
      if (data.job.status === "failed" || data.job.status === "cancelled") {
        throw new Error(data.job.error || "The task did not finish. Please try again.");
      }
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error("This is still running. Reload the page in a few minutes to see the result.");
}
