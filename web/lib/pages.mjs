// The small pages the server builds: change sections, unsubscribe, and their results.
// Same look as the fine print page: the nameplate, a double rule, one column.
// `body` is trusted markup written in handlers.mjs. Anything that came from a request is
// escaped there with esc() before it gets here.

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const FONTS = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Libre+Franklin:wght@400;500;600;700&amp;family=Old+Standard+TT:ital,wght@0,400;0,700;1,400&amp;display=swap">';

const CSS = `
body{margin:0;background:#FFFFFF;color:#111111;font-family:'Libre Franklin',Arial,sans-serif}
a{color:#111111}a:hover{color:#555555}
input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid #111111;outline-offset:2px}
.wrap{max-width:760px;margin:0 auto;padding:24px 24px 56px}
.plate{display:flex;flex-wrap:wrap;gap:8px 24px;justify-content:space-between;align-items:center;border-bottom:4px double #111111;padding-bottom:12px}
.plate .name{font-family:'Old Standard TT',Georgia,serif;font-weight:700;font-size:1.8rem;letter-spacing:-0.02em;text-decoration:none}
.plate .back{display:inline-flex;align-items:center;min-height:44px;font-size:14px;font-weight:500}
h1{margin:32px 0 20px;font-family:'Old Standard TT',Georgia,serif;font-weight:700;font-size:clamp(2.2rem,6vw,3.2rem);line-height:1.02;letter-spacing:-0.02em}
p{margin:0 0 16px;font-size:16px;line-height:1.6;color:#222222;max-width:34rem}
.small{font-size:14px;color:#444444}
.note{border:1px solid #111111;padding:12px 16px;font-size:15px}
fieldset{margin:0 0 24px;padding:0;border:0;min-width:0;max-width:30rem;border-bottom:1px solid rgba(0,0,0,0.3)}
legend{padding:0;margin-bottom:8px;font-size:13px;font-weight:600}
.row{display:flex;align-items:center;gap:12px;min-height:46px;border-top:1px solid rgba(0,0,0,0.3);cursor:pointer;font-size:15px;font-weight:500}
.row input{width:20px;height:20px;accent-color:#111111;flex:none}
form{margin:0 0 20px}
.primary{height:54px;padding:0 28px;border:0;border-radius:999px;background:#111111;color:#FFFFFF;font:inherit;font-size:16px;font-weight:600;cursor:pointer}
footer{margin-top:40px;border-top:1px solid #CCCCCC;padding-top:12px;font-size:13px;color:#444444}
`;

export function page({ title, heading, body }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}: The Simsim Brief</title>
${FONTS}
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
<header class="plate">
<a class="name" href="/">The Simsim Brief</a>
<a class="back" href="/">Back to the waitlist</a>
</header>
<main>
<h1>${esc(heading)}</h1>
${body}
</main>
<footer><a href="/legal">Terms, privacy, AI disclosure, and accessibility</a></footer>
</div>
</body>
</html>
`;
}
