<script lang="ts">
  import { CheckCircle, CircleAlert, RefreshCw, Send, TestTube } from "lucide-svelte";
  import { unflatten } from "devalue";

  let { data, form } = $props();
  const settingsMap = $derived(
    Object.fromEntries(data.settings.map((s) => [s.key, s.masked])),
  );

  const DEFAULT_URLS: Record<string, string> = {
    openai: "https://api.openai.com/v1",
    anthropic: "https://api.anthropic.com/v1",
    kilo: "https://ai-gateway.kilo.ai/api/v1",
    groq: "https://api.groq.com/openai/v1",
    deepseek: "https://api.deepseek.com/v1",
    gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
    mistral: "https://api.mistral.ai/v1",
    openrouter: "https://openrouter.ai/api/v1",
    ollama: "http://localhost:11434",
  };

  let providerEl: HTMLSelectElement | undefined;
  let urlEl: HTMLInputElement | undefined;
  let fetching = $state(false);
  let fetchError = $state("");

  function onProviderChange() {
    if (!providerEl || !urlEl) return;
    const p = providerEl.value;
    const current = urlEl.value.trim();
    // Swap the URL when it is blank or still a default from another provider;
    // keep a custom URL the admin typed manually.
    if (current === "" || Object.values(DEFAULT_URLS).includes(current)) {
      urlEl.value = DEFAULT_URLS[p] ?? "";
    }
  }

  async function fetchModels() {
    fetching = true;
    fetchError = "";
    const fd = new FormData();
    fd.append("ai.provider", providerEl?.value ?? "");
    fd.append("ai.apiKey", (document.querySelector('[name="ai.apiKey"]') as HTMLInputElement)?.value ?? "");
    fd.append("ai.baseURL", urlEl?.value ?? "");
    try {
      const res = await fetch("?/fetchModels", { method: "POST", body: fd });
      const json = await res.json();
      // SvelteKit wraps action results in { type, status, location, data } and
      // serializes `data` with devalue (a flattened index format), so unwrap
      // and unflatten it before reading fields.
      let result: any = json?.data ?? json ?? {};
      if (typeof result === "string") {
        try {
          result = unflatten(JSON.parse(result));
        } catch {
          result = {};
        }
      }
      const errorText =
        typeof result?.error === "string"
          ? result.error
          : (result?.error?.message ?? json?.error?.message ?? "");
      if (json?.type === "failure" || json?.type === "error" || json?.type === "redirect") {
        fetchError = errorText || "Failed to fetch models.";
        return;
      }
      if (result.models && result.models.length > 0) {
        populateModelSelect(result.models);
      } else {
        fetchError = errorText || "No models returned. Check your API key and base URL.";
      }
    } catch {
      fetchError = "Failed to fetch models.";
    } finally {
      fetching = false;
    }
  }

  function populateModelSelect(models: { id: string; name: string; free: boolean }[]) {
    const select = document.querySelector('[name="ai.model"]') as HTMLSelectElement;
    if (!select) return;
    const prev = select.value;
    select.innerHTML = "";
    for (const m of models) {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = m.free ? `${m.name} (free)` : m.name;
      if (m.id === prev) opt.selected = true;
      select.appendChild(opt);
    }
  }
</script>

<svelte:head><title>Admin — CareerGroove</title></svelte:head>

<header class="row-between">
  <div>
    <p class="kicker">Tools</p>
    <h1>Admin</h1>
    <p class="muted">AI providers, search, and SMTP. Secrets are encrypted at rest.</p>
  </div>
</header>

{#if form?.aiTest}
  <p class={form.aiTest.ok ? "success mt-2" : "error mt-2"} role="alert">
    {form.aiTest.ok ? "AI connection OK." : `AI connection failed: ${form.aiTest.error}`}
  </p>
{/if}

{#if form?.smtpTest}
  <p class={form.smtpTest.ok ? "success mt-2" : "error mt-2"} role="alert">
    {form.smtpTest.ok ? "Test email sent." : `SMTP failed: ${form.smtpTest.error}`}
  </p>
{/if}

<form method="POST" action="?/save" class="stack mt-3">
  <section class="panel panel-pad">
    <p class="kicker">AI</p>
    <h2>Provider configuration</h2>
    {#if data.apiKeyCorrupt}
      <p class="error mt-2">The saved API key looks like a masked placeholder, not a real key.
        Re-enter your full key below and save to fix it.</p>
    {/if}
    <div class="grid-2 mt-2">
      <label class="field"><span class="label">Provider</span><select class="select" name="ai.provider" bind:this={providerEl} onchange={onProviderChange}>
        <option value="openai">OpenAI</option>
        <option value="anthropic">Anthropic</option>
        <option value="kilo">Kilo (kilo.ai)</option>
        <option value="groq">Groq</option>
        <option value="deepseek">DeepSeek</option>
        <option value="gemini">Google Gemini</option>
        <option value="mistral">Mistral</option>
        <option value="openrouter">OpenRouter</option>
        <option value="ollama">Ollama (local)</option>
      </select></label>
      <label class="field"><span class="label">Model</span>
        <div class="row">
          <select class="input" name="ai.model" id="ai-model">
            <option value={settingsMap["ai.model"] ?? ""}>{settingsMap["ai.model"] ?? "Select a model..."}</option>
          </select>
          <button type="button" class="btn btn-sm" onclick={fetchModels} disabled={fetching}>
            <RefreshCw size={13} class={fetching ? "spin" : ""} /> {fetching ? "Fetching..." : "Fetch models"}
          </button>
        </div>
      </label>
      <label class="field"><span class="label">API key</span><input class="input" type="password" autocomplete="new-password" name="ai.apiKey" placeholder={settingsMap["ai.apiKey"] ? "Saved — leave blank to keep" : "Enter your API key"} /></label>
      <label class="field"><span class="label">Base URL</span><input class="input" name="ai.baseURL" bind:this={urlEl} value={settingsMap["ai.baseURL"] ?? ""} placeholder="https://api.openai.com/v1" /></label>
    </div>
    {#if fetchError}
      <p class="error mt-2">{fetchError}</p>
    {/if}
    <button class="btn btn-sm mt-2" type="submit" formaction="?/testAi">Test connection</button>
  </section>

  <section class="panel panel-pad mt-3">
    <p class="kicker">Search</p>
    <h2>Search key</h2>
    <label class="field mt-2"><span class="label">Search key</span><input class="input" name="search.key" value={settingsMap["search.key"] ?? ""} /></label>
  </section>

  <section class="panel panel-pad mt-3">
    <p class="kicker">Email</p>
    <h2>SMTP</h2>
    <div class="grid-2 mt-2">
      <label class="field"><span class="label">Host</span><input class="input" name="smtp.host" value={settingsMap["smtp.host"] ?? ""} /></label>
      <label class="field"><span class="label">Port</span><input class="input" name="smtp.port" value={settingsMap["smtp.port"] ?? ""} /></label>
      <label class="field"><span class="label">User</span><input class="input" name="smtp.user" value={settingsMap["smtp.user"] ?? ""} /></label>
      <label class="field"><span class="label">Password</span><input class="input" type="password" autocomplete="new-password" name="smtp.password" placeholder={settingsMap["smtp.password"] ? "Saved — leave blank to keep" : "SMTP password"} /></label>
      <label class="field"><span class="label">From</span><input class="input" name="smtp.from" value={settingsMap["smtp.from"] ?? ""} /></label>
      <label class="field check"><input type="checkbox" name="smtp.secure" /> Use TLS</label>
    </div>
    <div class="row mt-2">
      <input class="input flex-1" name="testEmail" placeholder="Test email address" />
      <button class="btn btn-sm" type="submit" formaction="?/testSmtp"><Send size={14} /> Test SMTP</button>
    </div>
  </section>

  <button class="btn btn-primary mt-3" type="submit"><TestTube size={15} /> Save settings</button>
</form>

<style>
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
  .error {
    border: 2px solid var(--ink);
    border-left: 8px solid var(--rust);
    background: #f7d9d1;
    padding: 10px 14px;
    font-size: 13px;
    font-weight: 600;
  }
</style>