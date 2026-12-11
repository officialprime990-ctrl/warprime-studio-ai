// Starts the free GitHub Actions cloud worker (.github/workflows/render.yml) right away when a
// film is queued. Needs GH_DISPATCH_TOKEN (fine-grained token, this repo only, Actions: read & write).
// Without it the workflow's 15-minute schedule still picks the film up.
export async function kickCloudWorker(reason = "film queued") {
  const token = process.env.GH_DISPATCH_TOKEN;
  if (!token) return { dispatched: false, why: "GH_DISPATCH_TOKEN not set; schedule fallback (≤15 min)" };
  const repo = process.env.GH_REPO || "officialprime990-ctrl/warprime-studio-ai";
  const wf = process.env.GH_WORKFLOW || "render.yml";
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${wf}/dispatches`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "warprime-studio-ai",
      },
      body: JSON.stringify({ ref: "main", inputs: { reason: String(reason).slice(0, 80) } }),
      signal: AbortSignal.timeout(10000),
    });
    if (r.status === 204) return { dispatched: true };
    return { dispatched: false, why: `GitHub ${r.status}: ${(await r.text()).slice(0, 160)}` };
  } catch (e) {
    return { dispatched: false, why: e.message };
  }
}
