<script lang="ts">
  import { ArrowLeft, FilePlus, LoaderCircle, Sparkles } from "lucide-svelte";

  let { data, form } = $props();

  const preselected = $derived(
    data.applications.find((app: { id: string }) => app.id === data.preselectedId),
  );
  let title = $state(
    preselected ? `Resume — ${preselected.company} ${preselected.title}` : "",
  );
  let kind = $state("resume");
  let applicationId = $state(data.preselectedId ?? "");
  let body = $state("");
  let generating = $state(false);

  // When the generate action returns, load the draft into the editor and
  // stop the spinner.
  $effect(() => {
    const text = form?.aiText;
    if (typeof text === "string" && text) body = text;
    if (form?.aiText || form?.error || form?.message) generating = false;
  });
</script>

<svelte:head><title>New document — CareerGroove</title></svelte:head>

<a class="back" href="/documents"><ArrowLeft size={15} /> Documents</a>

{#if form?.error}
  <p class="error mt-2" role="alert">{form.error}</p>
{/if}
{#if form?.message}
  <p class="success mt-2" role="status">{form.message}</p>
{/if}

<header class="mt-2">
  <p class="kicker">Document</p>
  <h1>New document</h1>
  {#if preselected}
    <p class="muted mt-1">For {preselected.company} — {preselected.title}</p>
  {/if}
</header>

<form method="POST" action="?/create" class="stack mt-3" onsubmit={() => (generating = true)}>
  <div class="grid-2">
    <label class="field">
      <span class="label">Title</span>
      <input class="input" name="title" placeholder="Tailored resume — Acme Corp" required bind:value={title} />
    </label>
    <label class="field">
      <span class="label">Kind</span>
      <select class="select" name="kind" bind:value={kind}>
        <option value="resume">Resume</option>
        <option value="cover_letter">Cover letter</option>
        <option value="other">Other</option>
      </select>
    </label>
    <label class="field">
      <span class="label">Application</span>
      <select class="select" name="applicationId" bind:value={applicationId}>
        <option value="">None</option>
        {#each data.applications as app}
          <option value={app.id}>{app.company} — {app.title}</option>
        {/each}
      </select>
    </label>
  </div>
  <label class="field">
    <span class="label">Content (Markdown)</span>
    <textarea class="textarea" name="bodyMarkdown" rows="24" bind:value={body}
      placeholder="Write it by hand, or pick an application above and use AI to tailor it to the job description."></textarea>
  </label>
  <div class="row">
    <button class="btn btn-primary" type="submit"><FilePlus size={15} /> Create document</button>
    <button
      class="btn btn-ghost"
      type="submit"
      formaction="?/generate"
      disabled={generating}
    >
      {#if generating}<LoaderCircle size={15} class="spin" /> Generating…{:else}<Sparkles size={15} /> Generate tailored {kind === "cover_letter" ? "cover letter" : "resume"}{/if}
    </button>
    <a class="btn btn-ghost" href="/documents">Cancel</a>
  </div>
  <p class="muted">AI writes a first draft from your profile + the job description (ATS-optimized: exact keywords, standard headings, your real facts only). Review it here, then Create document.</p>
</form>

<style>
  .back {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
  }
  .spin {
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
  .success {
    border: 2px solid var(--ink);
    border-left: 8px solid var(--green);
    background: #e5f8d9;
    padding: 10px 14px;
    font-size: 13px;
    font-weight: 600;
  }
</style>
