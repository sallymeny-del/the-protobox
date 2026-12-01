// The Protobox — blog with owner login, running as a Cloudflare Worker.
// Public pages are rendered from posts stored in a KV namespace (binding: POSTS).
// The owner logs in at /login with ADMIN_USER + the password stored as the
// Worker secret ADMIN_PASSWORD (set from a GitHub repo secret at deploy time;
// never in code, never in chat). Sessions are signed cookies (HMAC keyed with
// that same secret, so no extra secret is needed).

const SESSION_TTL = 60 * 60 * 24 * 7; // 7 days

function esc(s = "") {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function sign(value, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function makeSession(env) {
  const payload = `admin.${Date.now() + SESSION_TTL * 1000}`;
  return `${payload}.${await sign(payload, env.ADMIN_PASSWORD)}`;
}

async function isAdmin(req, env) {
  const cookie = req.headers.get("Cookie") || "";
  const m = cookie.match(/session=([^;]+)/);
  if (!m) return false;
  const [payload, sig] = decodeURIComponent(m[1]).split(/\.(?=[^.]*$)/);
  if (!payload || !sig) return false;
  if (await sign(payload, env.ADMIN_PASSWORD) !== sig) return false;
  const exp = Number(payload.split(".")[1]);
  return Number.isFinite(exp) && exp > Date.now();
}

function page(title, body, admin = false) {
  return new Response(`<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)} — The Protobox</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box;margin:0;padding:0}
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#101418;color:#e8edf2;line-height:1.6}
header{background:#161c22;border-bottom:1px solid #26303a;padding:1rem 1.5rem;display:flex;flex-wrap:wrap;gap:1rem;align-items:baseline}
.logo{font-size:1.5rem;font-weight:800}.logo span{color:#ffb454}
nav{margin-left:auto;display:flex;gap:1.25rem;flex-wrap:wrap}nav a{color:#aeb9c4;text-decoration:none;font-weight:600}nav a:hover{color:#ffb454}
main{max-width:860px;margin:0 auto;padding:2rem 1.5rem 3rem}
h1{font-size:2.2rem;margin-bottom:.75rem}h2{margin:1.5rem 0 .75rem}
.card{background:#161c22;border:1px solid #26303a;border-radius:12px;padding:1.25rem;margin-bottom:1rem}
.card p,.muted{color:#aeb9c4}a{color:#ffb454}
input,textarea{width:100%;background:#0d1114;border:1px solid #26303a;border-radius:8px;color:#e8edf2;padding:.6rem;margin:.3rem 0 1rem;font:inherit}
button,.btn{background:#ffb454;color:#101418;border:0;border-radius:8px;padding:.6rem 1.1rem;font-weight:700;cursor:pointer;text-decoration:none;display:inline-block}
.btn.secondary{background:#26303a;color:#e8edf2}
footer{border-top:1px solid #26303a;padding:1.5rem;text-align:center;color:#7d8894}
.post-body{white-space:pre-wrap}
</style></head><body>
<header><div class="logo">The <span>Protobox</span></div>
<nav><a href="/">Home</a><a href="/#projects">Projects</a><a href="/#about">About</a>${admin ? '<a href="/admin">Admin</a><a href="/logout">Log out</a>' : '<a href="/login">Owner login</a>'}</nav></header>
<main>${body}</main><footer>The Protobox — A blog about 3D projects.</footer></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

async function listPosts(env) {
  const raw = await env.POSTS.get("posts:index");
  const ids = raw ? JSON.parse(raw) : [];
  const posts = [];
  for (const id of ids) {
    const p = await env.POSTS.get(`post:${id}`, "json");
    if (p) posts.push(p);
  }
  return posts.sort((a, b) => b.created - a.created);
}

async function saveIndex(env, posts) {
  await env.POSTS.put("posts:index", JSON.stringify(posts.map((p) => p.id)));
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    const admin = await isAdmin(req, env);

    /* Project Nova update feed */ if (path === "/ai-game-controller/stable-feed.json" && req.method === "GET") { const feed = { stable: { version: "1.2.0", url: "https://github.com/sallymeny-del/the-protobox/releases/download/nova-v1.2.0/AI-Game-Controller-1.2.0.exe", sha256: "ff01fa7faf0e25486228a9177de32f68e45e2b326f2bfe33439a19ae50ec75e4", notes: "Training Rooms update: Kamino-style parallel training rooms (same settings together or separate), wall-aware targets and bystanders, example replays where Nova struggles, live feed for Klace, taskbar fix, and Klace live checks.", publishedAt: "2026-12-01T09:06:00Z" }, dev: { version: "1.2.0", notes: "DEV 1.2.0: Training Rooms update with live feed and Klace live checks.", publishedAt: "2026-12-01T09:06:00Z" } }; return new Response(JSON.stringify(feed, null, 2), { headers: { "Content-Type": "application/json" } }); } // ---- public blog ----
    if (path === "/" && req.method === "GET") {
      const posts = await listPosts(env);
      const cards = posts.length
        ? posts.map((p) => `<article class="card"><h3><a href="/post/${p.id}">${esc(p.title)}</a></h3><p class="muted">${new Date(p.created).toLocaleDateString()}</p><p>${esc(p.body.slice(0, 200))}${p.body.length > 200 ? "…" : ""}</p></article>`).join("")
        : `<div class="card"><p>No posts yet. The owner can log in and write the first one.</p></div>`;
      return page("Notes from the workbench", `<h1>Notes from the workbench</h1><p class="muted">The Protobox is a blog about 3D projects — what gets printed, what works, and what melts along the way.</p><h2>Latest posts</h2>${cards}<h2 id="projects">Projects</h2><div class="card"><p>An overview of the 3D projects featured on the blog.</p></div><h2 id="about">About</h2><div class="card"><p>The Protobox is where 3D printing projects get documented — builds, experiments, and lessons learned, one print at a time.</p></div>`, admin);
    }

    const postMatch = path.match(/^\/post\/([a-z0-9-]+)$/);
    if (postMatch && req.method === "GET") {
      const p = await env.POSTS.get(`post:${postMatch[1]}`, "json");
      if (!p) return new Response("Post not found", { status: 404 });
      return page(p.title, `<article class="card"><h1>${esc(p.title)}</h1><p class="muted">${new Date(p.created).toLocaleDateString()}</p><div class="post-body">${esc(p.body)}</div></article><p><a href="/">← Back to all posts</a></p>`, admin);
    }

    // ---- login / logout ----
    if (path === "/login" && req.method === "GET") {
      if (admin) return Response.redirect(new URL("/admin", url), 302);
      return page("Owner login", `<h1>Owner login</h1><div class="card"><form method="POST" action="/login"><label>Username<input name="username" autocomplete="username" required></label><label>Password<input name="password" type="password" autocomplete="current-password" required></label><button type="submit">Log in</button></form></div>`);
    }
    if (path === "/login" && req.method === "POST") {
      const form = await req.formData();
      const user = String(form.get("username") || "");
      const pass = String(form.get("password") || "");
      if (user === env.ADMIN_USER && pass === env.ADMIN_PASSWORD) {
        const session = await makeSession(env);
        return new Response(null, { status: 302, headers: { Location: "/admin", "Set-Cookie": `session=${encodeURIComponent(session)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL}` } });
      }
      return page("Owner login", `<h1>Owner login</h1><div class="card"><p>That username or password didn't match. Try again.</p><form method="POST" action="/login"><label>Username<input name="username" autocomplete="username" required></label><label>Password<input name="password" type="password" autocomplete="current-password" required></label><button type="submit">Log in</button></form></div>`);
    }
    if (path === "/logout") {
      return new Response(null, { status: 302, headers: { Location: "/", "Set-Cookie": "session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" } });
    }

    // ---- admin: post and edit ----
    if (path.startsWith("/admin")) {
      if (!admin) return Response.redirect(new URL("/login", url), 302);

      if (path === "/admin" && req.method === "GET") {
        const posts = await listPosts(env);
        const rows = posts.map((p) => `<div class="card"><h3>${esc(p.title)}</h3><p class="muted">${new Date(p.created).toLocaleDateString()}</p><p><a class="btn secondary" href="/admin/edit/${p.id}">Edit</a> <a class="btn secondary" href="/post/${p.id}">View</a></p><form method="POST" action="/admin/delete/${p.id}" onsubmit="return confirm('Delete this post?')"><button type="submit">Delete</button></form></div>`).join("");
        return page("Admin", `<h1>Admin</h1><div class="card"><h2>New post</h2><form method="POST" action="/admin/new"><label>Title<input name="title" required></label><label>Post text<textarea name="body" rows="8" required></textarea></label><button type="submit">Publish post</button></form></div><h2>Your posts</h2>${rows || '<p class="muted">No posts yet.</p>'}`, true);
      }
      if (path === "/admin/new" && req.method === "POST") {
        const form = await req.formData();
        const id = Date.now().toString(36);
        const post = { id, title: String(form.get("title") || "Untitled"), body: String(form.get("body") || ""), created: Date.now() };
        await env.POSTS.put(`post:${id}`, JSON.stringify(post));
        const posts = await listPosts(env); posts.push(post); await saveIndex(env, posts);
        return Response.redirect(new URL("/admin", url), 302);
      }
      const editMatch = path.match(/^\/admin\/edit\/([a-z0-9-]+)$/);
      if (editMatch && req.method === "GET") {
        const p = await env.POSTS.get(`post:${editMatch[1]}`, "json");
        if (!p) return new Response("Post not found", { status: 404 });
        return page("Edit post", `<h1>Edit post</h1><div class="card"><form method="POST" action="/admin/edit/${p.id}"><label>Title<input name="title" value="${esc(p.title)}" required></label><label>Post text<textarea name="body" rows="10" required>${esc(p.body)}</textarea></label><button type="submit">Save changes</button> <a class="btn secondary" href="/admin">Cancel</a></form></div>`, true);
      }
      if (editMatch && req.method === "POST") {
        const p = await env.POSTS.get(`post:${editMatch[1]}`, "json");
        if (!p) return new Response("Post not found", { status: 404 });
        const form = await req.formData();
        p.title = String(form.get("title") || p.title); p.body = String(form.get("body") || "");
        await env.POSTS.put(`post:${p.id}`, JSON.stringify(p));
        return Response.redirect(new URL("/admin", url), 302);
      }
      const delMatch = path.match(/^\/admin\/delete\/([a-z0-9-]+)$/);
      if (delMatch && req.method === "POST") {
        await env.POSTS.delete(`post:${delMatch[1]}`);
        const posts = (await listPosts(env)).filter((p) => p.id !== delMatch[1]);
        await saveIndex(env, posts);
        return Response.redirect(new URL("/admin", url), 302);
      }
    }

    return new Response("Not found", { status: 404 });
  },
};
