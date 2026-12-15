// HTML shell for the hub's pages. The styles are shadcn's neutral palette,
// like the apps themselves, with a glow in the page's app colors.
export function page(
  title: string,
  body: string,
  options: {
    // Full width layout without the title heading, for the marketing pages
    wide?: boolean
    // Links on the right of the top bar
    nav?: string
    description?: string
    // HSL values for the glow at the top, e.g. ["217 91% 60%", "25 95% 53%"]
    colors?: [string, string]
    // The app's icon on its pages, e.g. { path: "/luvachat/favicon.png", type: "image/png" }
    favicon?: { path: string; type: string }
    status?: number
  } = {},
) {
  const [glowA, glowB] = options.colors ?? ["262 83% 58%", "217 91% 60%"]
  const favicon = options.favicon ?? { path: "/logo.svg", type: "image/svg+xml" }
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <title>${title === "Luvaflare" ? title : `${escape(title)} · Luvaflare`}</title>
    <meta name="description" content="${escape(options.description ?? "Apps you run on your own Cloudflare account. Sign in with Cloudflare and they're set up in a minute.")}">
    <meta name="color-scheme" content="light dark">
    <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
    <meta name="theme-color" content="#0a0a0a" media="(prefers-color-scheme: dark)">
    <link rel="icon" href="${favicon.path}" type="${favicon.type}">
    <style>
      /* Neutral shadcn palette, same values as the apps */
      :root {
        color-scheme: light dark;
        --background: 0 0% 100%; --foreground: 0 0% 3.9%; --card: 0 0% 100%;
        --primary: 0 0% 9%; --primary-foreground: 0 0% 98%; --accent: 0 0% 96.1%;
        --muted-foreground: 0 0% 45.1%; --border: 0 0% 89.8%; --ring: 0 0% 63.9%;
        --ok: 142 71% 35%; --destructive: 0 84.2% 60.2%;
        --glow-a: ${glowA}; --glow-b: ${glowB}; --glow-mid: ${glowA === glowB ? glowA : "262 83% 58%"};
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
      html { background: hsl(var(--background)); }
      body {
        font: 16px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
        margin: 0; min-height: 100vh; display: flex; flex-direction: column;
        color: hsl(var(--foreground)); -webkit-font-smoothing: antialiased;
        /* A purple glow between two colors, since blue and orange mix to gray */
        background:
          radial-gradient(ellipse 45% 420px at 10% -80px, hsl(var(--glow-a) / 0.24), transparent),
          radial-gradient(ellipse 45% 420px at 50% -120px, hsl(var(--glow-mid) / 0.2), transparent),
          radial-gradient(ellipse 45% 420px at 90% -80px, hsl(var(--glow-b) / 0.24), transparent),
          hsl(var(--background));
        background-repeat: no-repeat;
      }
      .container { width: 100%; max-width: 1120px; margin: 0 auto; padding: 0 max(16px, env(safe-area-inset-right)) 0 max(16px, env(safe-area-inset-left)); }
      main.container { flex: 1; padding-bottom: 80px; }
      main.narrow { max-width: 720px; padding-top: 32px; }
      h1 { font-size: 32px; font-weight: 700; letter-spacing: -0.025em; margin: 0 0 24px; }
      h2 { font-size: 20px; font-weight: 600; letter-spacing: -0.015em; margin: 0 0 4px; }
      a { color: inherit; text-underline-offset: 3px; }
      small, .hint { color: hsl(var(--muted-foreground)); }
      small { font-size: 14px; }
      code { font: 14px ui-monospace, SFMono-Regular, Menlo, monospace; background: hsl(var(--accent)); padding: 1px 5px; border-radius: 4px; }
      pre { white-space: pre-wrap; overflow-wrap: anywhere; }
      .hint { font-size: 14px; margin: 6px 0 0; }
      .card { border: 1px solid hsl(var(--border)); border-radius: 12px; padding: 24px; background: hsl(var(--card)); box-shadow: 0 1px 2px #0000000d; }

      /* Top bar */
      .topbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; height: 72px; padding-top: env(safe-area-inset-top); }
      .brand { display: inline-flex; align-items: center; gap: 12px; font-weight: 700; font-size: 22px; letter-spacing: -0.02em; text-decoration: none; }
      .brand img { width: 36px; height: 36px; }
      .topbar nav { display: flex; gap: 24px; }
      .topbar nav a { display: inline-flex; align-items: center; min-height: 44px; font-weight: 600; text-decoration: none; text-underline-offset: 4px; }
      .topbar nav a:hover { text-decoration: underline; }
      .topbar nav a:focus-visible { outline: none; text-decoration: underline; text-decoration-thickness: 2px; }
      .topbar.centered { justify-content: center; }
      footer { padding: 24px 0 max(24px, env(safe-area-inset-bottom)); border-top: 1px solid hsl(var(--border)); }
      footer p { margin: 0; font-size: 14px; color: hsl(var(--muted-foreground)); text-align: center; }

      /* Forms and buttons */
      label { display: block; margin: 20px 0 6px; font-weight: 500; }
      input, select {
        width: 100%; height: 40px; padding: 0 12px; font: inherit; color: inherit;
        background: transparent; border: 1px solid hsl(var(--border)); border-radius: 6px;
      }
      input::placeholder { color: hsl(var(--muted-foreground)); }
      input[type=file] { height: auto; padding: 8px 12px; }
      details.custom-build { margin-top: 20px; }
      details.custom-build summary { cursor: pointer; font-size: 14px; color: hsl(var(--muted-foreground)); }
      input:focus-visible, select:focus-visible, .btn:focus-visible {
        outline: none; border-color: hsl(var(--ring)); box-shadow: 0 0 0 3px hsl(var(--ring) / 0.3);
      }
      .btn {
        display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 40px; padding: 0 16px;
        font: inherit; font-weight: 500; text-decoration: none; cursor: pointer; user-select: none; white-space: nowrap;
        color: inherit; background: hsl(var(--background));
        border: 1px solid hsl(var(--border)); border-radius: 6px; box-shadow: 0 1px 2px #0000000d;
        transition: background 0.15s, transform 0.15s;
      }
      .btn:hover { background: hsl(var(--accent)); }
      .btn:active { transform: translateY(1px); }
      .btn-sm { height: 36px; padding: 0 14px; font-size: 14px; }
      .btn svg { flex: none; width: 1.25em; height: 1.25em; }
      .btn-lg { height: 48px; padding: 0 22px; border-radius: 8px; }
      .btn-primary { background: hsl(var(--primary)); color: hsl(var(--primary-foreground)); border-color: transparent; }
      .btn-primary:hover { background: hsl(var(--primary) / 0.88); }
      .btn-ghost { background: transparent; border-color: transparent; box-shadow: none; }
      .btn-ghost:hover { background: hsl(var(--accent)); }
      .btn-danger { background: hsl(var(--destructive)); color: #fff; border-color: transparent; }
      .btn-danger:hover { background: hsl(var(--destructive) / 0.88); }
      .btn:disabled { opacity: 0.5; cursor: not-allowed; }
      /* A "⋯" menu of row actions */
      details.menu { position: relative; }
      details.menu summary { list-style: none; font-size: 18px; }
      details.menu summary::-webkit-details-marker { display: none; }
      .menu-items { position: absolute; right: 0; top: calc(100% + 4px); z-index: 10; display: flex; flex-direction: column; min-width: 180px; padding: 4px; }
      .menu-items .btn { width: 100%; justify-content: flex-start; }
      .menu-items .danger { color: hsl(var(--destructive)); }
      dialog.card { width: calc(100% - 32px); max-width: 440px; color: inherit; }
      dialog::backdrop { background: #0008; }
      @media (pointer: coarse) { .btn, .btn-sm { min-height: 44px; } }
      .card .btn-primary { margin-top: 24px; }
      .buttons { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 20px; }
      .card .buttons .btn-primary { margin-top: 0; }
      /* Own chevron so the select lines up with text inputs */
      select {
        appearance: none; padding-right: 36px;
        background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='none' stroke='%23737373' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' viewBox='0 0 24 24'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") no-repeat right 12px center;
      }

      /* A card holding rows (the install list) */
      .list { list-style: none; padding: 0 24px; margin: 0 0 24px; }
      .list > li { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 16px; padding: 16px 0; border-bottom: 1px solid hsl(var(--border)); }
      .list > li:last-child { border-bottom: 0; }
      .list .info { flex: 1 1 240px; min-width: 0; }
      .list .info strong { overflow-wrap: anywhere; }
      .list .info small { display: block; overflow-wrap: anywhere; }
      .list .info small a { text-decoration: none; }
      .list .info small a:hover { color: hsl(var(--foreground)); text-decoration: underline; }
      .list .actions { display: flex; gap: 8px; }
      .list .hint { margin: 0; padding: 20px 0; }
      #main > h2 { margin-bottom: 12px; }
      .app-icon { flex: none; width: 40px; height: 40px; border: 1px solid hsl(var(--border)); border-radius: 10px; background: #fff; }
      .badge {
        display: inline-block; margin-left: 6px; padding: 1px 8px; vertical-align: 1px;
        font-size: 12px; font-weight: 500; border-radius: 999px;
        background: hsl(var(--accent)); border: 1px solid hsl(var(--border));
      }
      .section-title { font-size: 14px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: hsl(var(--muted-foreground)); margin: 0 0 12px; }

      /* Install progress and permissions: a checklist */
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
      .steps .skipped > span { border-color: transparent; background: hsl(38 92% 50%); color: #fff; }
      .perms-title { margin: 24px 0 0; font-weight: 500; }
      .perms { margin-top: 4px; }
      .perms li > span { border-color: transparent; background: hsl(var(--glow-a) / 0.15); color: hsl(var(--glow-a)); }
      @keyframes spin { to { transform: rotate(360deg); } }
      #result .hint { margin: 16px 0 0; }

      /* Landing page */
      .hero { text-align: center; padding: 40px 0 40px; }
      .eyebrow {
        display: inline-flex; align-items: center; gap: 8px; padding: 4px 12px; margin-bottom: 24px;
        font-size: 14px; font-weight: 500; border-radius: 999px;
        border: 1px solid hsl(var(--border)); background: hsl(var(--card) / 0.7); backdrop-filter: blur(8px);
      }
      .eyebrow::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: hsl(var(--ok)); box-shadow: 0 0 0 4px hsl(var(--ok) / 0.2); }
      .display { font-size: clamp(40px, 6vw, 64px); line-height: 1.04; letter-spacing: -0.045em; font-weight: 800; margin: 0 auto 20px; max-width: 900px; text-wrap: balance; }
      /* Purple in the middle, like the logo, since blue straight to orange turns gray */
      .gradient-text {
        background: linear-gradient(100deg, hsl(var(--glow-a)), hsl(262 83% 58%), hsl(var(--glow-b)));
        -webkit-background-clip: text; background-clip: text; color: transparent;
      }
      .lead { font-size: clamp(17px, 2.2vw, 20px); line-height: 1.55; color: hsl(var(--muted-foreground)); max-width: 640px; margin: 0 auto; text-wrap: pretty; }
      .hero .buttons { justify-content: center; margin-top: 32px; }
      .section { padding: 56px 0 0; }
      .section > h2 { font-size: clamp(26px, 4vw, 36px); letter-spacing: -0.03em; font-weight: 700; margin: 0 0 8px; text-align: center; }
      .section > .lead { text-align: center; margin-bottom: 32px; }
      .section > h2 + .features { margin-top: 24px; }
      .section > .buttons { justify-content: center; margin-top: 0; }
      .showcase { display: grid; gap: 24px; }
      @media (min-width: 860px) { .showcase { grid-template-columns: 1fr 1fr; } }
      .app-card {
        --app: var(--glow-a);
        position: relative; display: flex; flex-direction: column; overflow: hidden; text-decoration: none;
        border: 1px solid hsl(var(--border)); border-radius: 20px; background: hsl(var(--card));
        background-image: radial-gradient(ellipse 80% 60% at 50% 120%, hsl(var(--app) / 0.28), transparent);
        transition: transform 0.25s, box-shadow 0.25s, border-color 0.25s;
      }
      .app-card:hover { transform: translateY(-4px); border-color: hsl(var(--app) / 0.6); box-shadow: 0 24px 60px -24px hsl(var(--app) / 0.55); }
      .app-card .body { padding: 28px 28px 24px; }
      .app-card .head { display: flex; align-items: center; gap: 14px; margin-bottom: 14px; }
      .app-card .app-icon { width: 48px; height: 48px; border-radius: 12px; }
      .app-card h3 { margin: 0; font-size: 24px; letter-spacing: -0.02em; }
      .app-card .cover { text-decoration: none; outline: none; }
      .app-card .cover::after { content: ""; position: absolute; inset: 0; border-radius: 20px; }
      .app-card .cover:focus-visible::after { box-shadow: inset 0 0 0 3px hsl(var(--ring) / 0.6); }
      .app-card .links { position: relative; z-index: 1; display: flex; margin: -4px -8px -4px auto; }
      .app-card .links a {
        display: grid; place-items: center; width: 44px; height: 44px;
        border-radius: 50%; color: hsl(var(--muted-foreground));
        transition: color 0.15s, background 0.15s;
      }
      .app-card .links a:hover { color: hsl(var(--foreground)); background: hsl(var(--accent)); }
      .app-card .links a:focus-visible { outline: none; box-shadow: 0 0 0 3px hsl(var(--ring) / 0.4); }
      .app-card p { margin: 0; color: hsl(var(--muted-foreground)); }
      .app-card .more { display: inline-flex; align-items: center; gap: 6px; margin-top: 16px; font-weight: 600; color: hsl(var(--app)); }
      .app-card .more::after { content: "→"; transition: transform 0.2s; }
      .app-card:hover .more::after { transform: translateX(4px); }
      .app-card .peek { margin: 4px 28px 0; border-radius: 12px 12px 0 0; overflow: hidden; border: 1px solid hsl(var(--border)); border-bottom: 0; aspect-ratio: 16 / 9; box-shadow: 0 -8px 40px -12px hsl(var(--app) / 0.5); }
      .app-card .peek img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top left; transition: transform 0.4s; }
      .app-card:hover .peek img { transform: scale(1.03); }
      .teaser {
        display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px 32px;
        margin-top: 24px; padding: 28px; border-radius: 20px;
        border: 1px dashed hsl(var(--ring)); background: hsl(var(--card) / 0.5);
      }
      .teaser > div { flex: 1 1 320px; }
      .teaser h2 { font-size: 22px; margin: 0 0 6px; }
      .teaser p:not(.section-title) { margin: 0; color: hsl(var(--muted-foreground)); max-width: 640px; }
      .teaser .section-title { margin-bottom: 8px; }
      .teaser .badge { margin: 0; padding: 4px 12px; font-size: 14px; }
      .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 16px; padding: 0; list-style: none; }
      .chips li { font-size: 14px; padding: 2px 10px; border-radius: 999px; border: 1px solid hsl(var(--border)); background: hsl(var(--background) / 0.6); }
      .grid-3, .grid-4 { display: grid; gap: 16px; }
      @media (min-width: 720px) { .grid-3 { grid-template-columns: repeat(3, 1fr); } .grid-4 { grid-template-columns: repeat(2, 1fr); } }
      @media (min-width: 1000px) { .grid-4 { grid-template-columns: repeat(4, 1fr); } }
      .tile { padding: 24px; border-radius: 16px; border: 1px solid hsl(var(--border)); background: hsl(var(--card) / 0.7); }
      .tile h3 { margin: 0 0 6px; font-size: 18px; letter-spacing: -0.01em; }
      .tile p { margin: 0; font-size: 16px; color: hsl(var(--muted-foreground)); }
      .why { display: grid; gap: 28px; max-width: 680px; margin: 0 auto; }
      .why h3 { margin: 0 0 6px; font-size: 20px; letter-spacing: -0.01em; }
      .why p { margin: 0; font-size: 17px; line-height: 1.6; color: hsl(var(--muted-foreground)); text-wrap: pretty; }
      .tile .num {
        display: grid; place-items: center; width: 36px; height: 36px; margin-bottom: 16px;
        border-radius: 10px; font-weight: 700;
        background: hsl(var(--accent)); border: 1px solid hsl(var(--border));
      }

      /* App page */
      .app-hero { display: grid; gap: 40px; align-items: center; padding: 48px 0 24px; }
      @media (min-width: 960px) { .app-hero { grid-template-columns: 5fr 7fr; padding-top: 64px; } }
      .app-hero .app-icon { width: 64px; height: 64px; border-radius: 16px; margin-bottom: 20px; box-shadow: 0 8px 30px -8px hsl(var(--glow-a) / 0.6); }
      .app-hero .display { font-size: clamp(36px, 5vw, 56px); margin: 0 0 16px; }
      .app-hero .lead { margin: 0; }
      .app-hero .buttons { margin-top: 28px; }
      .app-hero .buttons + .buttons { margin-top: 12px; }
      .app-hero .hint { margin-top: 12px; }
      .app-name { margin: 0 0 8px; font-weight: 600; color: hsl(var(--glow-a)); }
      .shot { border-radius: 14px; overflow: hidden; border: 1px solid hsl(var(--border)); box-shadow: 0 40px 100px -30px hsl(var(--glow-a) / 0.6), 0 0 0 8px hsl(var(--glow-a) / 0.06); }
      .shot img { display: block; width: 100%; height: auto; }
      .features { display: grid; gap: 16px; }
      @media (min-width: 720px) { .features { grid-template-columns: 1fr 1fr; } }
      /* Install page */
      .install-step { max-width: 560px; margin: 40px auto 0; padding: 32px; }
      .install-step .app-icon { width: 56px; height: 56px; border-radius: 14px; margin-bottom: 16px; }
      .install-step h1 { margin: 0 0 4px; }
      .install-step > .hint { font-size: 16px; }
      .install-step .buttons { margin-top: 24px; }
      .install-step .buttons + .hint { font-size: 14px; margin-top: 16px; }
      @media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition: none !important; animation-duration: 0.01s !important; } }
    </style></head>
    <body>
      <header class="container topbar${options.nav ? "" : " centered"}">
        <a class="brand" href="/"><img src="/logo.svg" alt="">Luvaflare</a>
        ${options.nav ? `<nav>${options.nav}</nav>` : ""}
      </header>
      <main class="container${options.wide ? "" : " narrow"}">${options.wide ? "" : `<h1>${escape(title)}</h1>`}${body}</main>
      <footer><div class="container"><p>Free to use. Made by <a href="https://x.com/luvasimon">Simon Bengtsson</a>. Not affiliated with Cloudflare.</p></div></footer>
    </body></html>`,
    { status: options.status, headers: { "content-type": "text/html; charset=utf-8" } },
  )
}

export function escape(value: string) {
  return value.replace(
    /[&<>"]/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]!,
  )
}
