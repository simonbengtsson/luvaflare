import type { App } from "./apps"

// HTML shell for the hub's pages, in the app's name and icon. The styles are
// shadcn's neutral palette, like the apps themselves.
export function page(title: string, body: string, app?: App) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${app ? `${title} · ${app.name}` : title}</title>
    <link rel="icon" href="${app?.favicon.path ?? "/logo.png"}" type="${app?.favicon.type ?? "image/png"}">
    <style>
      /* Neutral shadcn palette, same values as the apps */
      :root {
        color-scheme: light dark;
        --background: 0 0% 100%; --foreground: 0 0% 3.9%; --card: 0 0% 100%;
        --primary: 0 0% 9%; --primary-foreground: 0 0% 98%; --accent: 0 0% 96.1%;
        --muted-foreground: 0 0% 45.1%; --border: 0 0% 89.8%; --ring: 0 0% 63.9%;
        --ok: 142 71% 35%; --destructive: 0 84.2% 60.2%;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --background: 0 0% 3.9%; --foreground: 0 0% 98%; --card: 0 0% 7%;
          --primary: 0 0% 98%; --primary-foreground: 0 0% 9%; --accent: 0 0% 14.9%;
          --muted-foreground: 0 0% 63.9%; --border: 0 0% 14.9%; --ring: 0 0% 45.1%;
          --ok: 142 69% 58%; --destructive: 0 72.2% 50.6%;
        }
      }
      *, *::before, *::after { box-sizing: border-box; }
      body {
        font: 16px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
        max-width: 720px; margin: 0 auto; padding: 48px 16px;
        background: hsl(var(--background)); color: hsl(var(--foreground));
        -webkit-font-smoothing: antialiased;
      }
      h1 { font-size: 32px; font-weight: 700; letter-spacing: -0.025em; margin: 0 0 24px; }
      h2 { font-size: 20px; font-weight: 600; letter-spacing: -0.015em; margin: 0 0 4px; }
      a { color: inherit; text-underline-offset: 3px; }
      small, .hint { color: hsl(var(--muted-foreground)); }
      small { font-size: 14px; }
      code { font: 13px ui-monospace, SFMono-Regular, Menlo, monospace; background: hsl(var(--accent)); padding: 1px 5px; border-radius: 4px; }
      pre { white-space: pre-wrap; overflow-wrap: anywhere; }
      .hint { font-size: 14px; margin: 6px 0 0; }
      .card { border: 1px solid hsl(var(--border)); border-radius: 12px; padding: 24px; background: hsl(var(--card)); box-shadow: 0 1px 2px #0000000d; }
      label { display: block; margin: 20px 0 6px; font-weight: 500; }
      input, select {
        width: 100%; height: 40px; padding: 0 12px; font: inherit; color: inherit;
        background: transparent; border: 1px solid hsl(var(--border)); border-radius: 6px;
      }
      input::placeholder { color: hsl(var(--muted-foreground)); }
      input:focus-visible, select:focus-visible, .btn:focus-visible {
        outline: none; border-color: hsl(var(--ring)); box-shadow: 0 0 0 3px hsl(var(--ring) / 0.3);
      }
      .btn {
        display: inline-flex; align-items: center; height: 40px; padding: 0 16px;
        font: inherit; font-weight: 500; text-decoration: none; cursor: pointer;
        color: inherit; background: hsl(var(--background));
        border: 1px solid hsl(var(--border)); border-radius: 6px; box-shadow: 0 1px 2px #0000000d;
      }
      .btn:hover { background: hsl(var(--accent)); }
      .btn-sm { height: 36px; padding: 0 14px; font-size: 14px; }
      .btn-primary { background: hsl(var(--primary)); color: hsl(var(--primary-foreground)); border-color: transparent; }
      .btn-primary:hover { background: hsl(var(--primary) / 0.9); }
      .btn-ghost { background: transparent; border-color: transparent; box-shadow: none; }
      .btn-ghost:hover { background: hsl(var(--accent)); }
      .card .btn-primary { margin-top: 24px; }
      /* A card holding rows (the install list) */
      .list { list-style: none; padding: 0 24px; margin: 0 0 24px; }
      .list > li { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 16px; padding: 16px 0; border-bottom: 1px solid hsl(var(--border)); }
      .list > li:last-child { border-bottom: 0; }
      .list .info { flex: 1 1 240px; min-width: 0; }
      .list .info small { display: block; overflow-wrap: anywhere; }
      .list .info small a { text-decoration: none; }
      .list .info small a:hover { color: hsl(var(--foreground)); text-decoration: underline; }
      .list .actions { display: flex; gap: 8px; }
      .list .hint { margin: 0; padding: 20px 0; }
      .app-icon { flex: none; width: 40px; height: 40px; border: 1px solid hsl(var(--border)); border-radius: 10px; }
      .lead { font-size: 16px; margin: -12px 0 32px; }
      .badge {
        display: inline-block; margin-left: 6px; padding: 1px 8px; vertical-align: 1px;
        font-size: 12px; font-weight: 500; border-radius: 999px;
        background: hsl(var(--accent)); border: 1px solid hsl(var(--border));
      }
      /* Install progress: a checklist of steps */
      .steps { list-style: none; padding: 0; margin: 16px 0 0; }
      .steps li { display: flex; gap: 12px; padding: 8px 0; }
      .steps li > span {
        flex: none; display: grid; place-items: center; width: 20px; height: 20px; margin-top: 2px;
        border: 2px solid hsl(var(--border)); border-radius: 50%; font-size: 11px; font-weight: 700;
      }
      .steps small { display: block; color: hsl(var(--muted-foreground)); overflow-wrap: anywhere; }
      .steps .pending { color: hsl(var(--muted-foreground)); }
      .steps .running > span { border-top-color: hsl(var(--foreground)); animation: spin 0.8s linear infinite; }
      .steps .done > span { border-color: transparent; background: hsl(var(--ok)); color: hsl(var(--background)); }
      .steps .failed > span { border-color: transparent; background: hsl(var(--destructive)); color: #fff; }
      .perms-title { margin: 24px 0 0; font-weight: 500; }
      .perms { margin-top: 4px; }
      .perms li > span { border-color: transparent; background: hsl(var(--accent)); }
      @keyframes spin { to { transform: rotate(360deg); } }
      #result .hint { margin: 16px 0 0; }
      .buttons { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 20px; }
      .card .buttons .btn-primary { margin-top: 0; }
      /* Own chevron so the select lines up with text inputs */
      select {
        appearance: none; padding-right: 36px;
        background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='none' stroke='%23737373' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' viewBox='0 0 24 24'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") no-repeat right 12px center;
      }
    </style></head>
    <body><h1>${title}</h1>${body}</body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  )
}

export function escape(value: string) {
  return value.replace(
    /[&<>"]/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]!,
  )
}
