/* GitHub Pages version: there is no Python server here, so this file plays the role of app.py.
   It answers the site's /api/... calls inside the browser and stores data in localStorage.
   NOTE: data is per-device (not shared between visitors) and the admin password below is visible
   to anyone who opens this file - fine for a demo, not for real use. */
(function () {
  const ADMIN_PASSWORD = "pushkara2026";   // <-- change this
  const KEY = "pm_complaints_v1", HKEY = "pm_history_v1", PKEY = "pm_photo_";
  const ROUTES = { "Road damage": "Roads & Transport", "Streetlight / electricity": "Electricity", "Water leakage": "Water Supply", "Garbage / sanitation": "Sanitation", "Damaged public toilet": "Public Facilities", "Blocked footpath": "Roads & Transport", "Waterlogging / flooding": "Disaster Response", "Damaged sign / signal": "Traffic Police", "Other public issue": "General Grievance" };
  const STATUSES = ["Received", "Needs review", "Verified", "Assigned", "In Progress", "Resolved", "Closed"];
  const REPORTERS = ["Citizen", "Volunteer", "Help-desk operator"];
  const PUBLIC = ["id", "category", "location", "latitude", "longitude", "status", "department", "priority", "created_at"];
  const ld = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
  const sv = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const isAdmin = () => sessionStorage.getItem("pm_admin") === "1";
  const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
  const now = () => new Date().toISOString();
  function prio(cat, desc) {
    const t = (cat + " " + desc).toLowerCase();
    if (["electric shock", "live wire", "fire", "collapse", "dangerous", "injury", "sparking"].some(k => t.includes(k))) return "Critical";
    if (["Road damage", "Waterlogging / flooding", "Streetlight / electricity"].includes(cat)) return "High";
    if (["Garbage / sanitation", "Water leakage", "Damaged public toilet"].includes(cat)) return "Medium";
    return "Low";
  }
  function hav(a, b, c, d) {
    const r = Math.PI / 180, p = (c - a) * r, l = (d - b) * r;
    const x = Math.sin(p / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(l / 2) ** 2;
    return 12742000 * Math.asin(Math.sqrt(x));
  }
  async function shrink(file) {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, 900 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.7);
  }
  const shape = r => { const d = { ...r }; delete d.client_ref; if (isAdmin()) return d; const o = {}; PUBLIC.forEach(k => o[k] = d[k]); return o; };

  async function handle(path, method, init) {
    const all = ld(KEY, []), hist = ld(HKEY, []);
    let m;
    if (path === "health") return J({ ok: true, database: "browser-storage", ai_model_configured: false });
    if (path === "admin/me") return J({ admin: isAdmin() });
    if (path === "admin/logout") { sessionStorage.removeItem("pm_admin"); return J({ admin: false }); }
    if (path === "admin/login") {
      let b = {}; try { b = JSON.parse(init.body); } catch (e) { }
      if (String(b.password || "") !== ADMIN_PASSWORD) return J({ error: "Incorrect password." }, 401);
      sessionStorage.setItem("pm_admin", "1"); return J({ admin: true });
    }
    if (path === "stats") {
      const st = {}, ct = {}, pr = {};
      all.forEach(r => { st[r.status] = (st[r.status] || 0) + 1; ct[r.category] = (ct[r.category] || 0) + 1; pr[r.priority] = (pr[r.priority] || 0) + 1; });
      return J({ total: all.length, statuses: st, priorities: pr, categories: Object.entries(ct).map(([category, n]) => ({ category, n })).sort((a, b) => b.n - a.n), in_progress: (st["Assigned"] || 0) + (st["In Progress"] || 0), resolved: (st["Resolved"] || 0) + (st["Closed"] || 0) });
    }
    if (path === "map-points") {
      return J({ items: all.filter(r => r.latitude != null && r.longitude != null).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 2000).map(r => ({ id: r.id, category: r.category, status: r.status, priority: r.priority, location: r.location, latitude: r.latitude, longitude: r.longitude })) });
    }
    if (path === "complaints" && method === "GET") {
      const p = new URL(init._url).searchParams;
      const page = Math.max(1, +p.get("page") || 1), per = Math.min(100, Math.max(1, +p.get("per_page") || 50));
      const q = (p.get("q") || "").trim().toLowerCase().slice(0, 100), st = (p.get("status") || "").trim();
      let rows = all.filter(r => (!st || r.status === st) && (!q || ["id", "category", "location"].concat(isAdmin() ? ["description"] : []).some(k => String(r[k] || "").toLowerCase().includes(q))));
      rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
      return J({ items: rows.slice((page - 1) * per, page * per).map(shape), total: rows.length, page, per_page: per, pages: Math.max(1, Math.ceil(rows.length / per)) });
    }
    if (path === "complaints" && method === "POST") {
      const f = init.body, g = k => String(f.get(k) || "").trim();
      const cat = g("category"), desc = g("description"), ref = g("client_ref").slice(0, 64);
      let rep = g("reporter_type"); if (!REPORTERS.includes(rep)) rep = "Citizen";
      if (!ROUTES[cat] || !desc) return J({ error: "Select a valid category and enter a description." }, 400);
      if (desc.length > 2000) return J({ error: "Description is too long (maximum 2000 characters)." }, 400);
      let lat = null, lon = null;
      if (g("latitude") || g("longitude")) {
        lat = parseFloat(g("latitude")); lon = parseFloat(g("longitude"));
        if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return J({ error: "Invalid GPS coordinates." }, 400);
      }
      const old = ref && all.find(r => r.client_ref === ref);
      if (old) return J({ id: old.id, status: old.status, department: old.department, priority: old.priority, ai: JSON.parse(old.ai_result || "{}"), possible_duplicate: null, repeat: true });
      const id = "PM-" + Array.from(crypto.getRandomValues(new Uint8Array(5))).map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
      let img = "", photoData = "";
      const ph = f.get("photo");
      const ai = { enabled: false, status: "not_run", message: "No photo supplied.", detections: [] };
      if (ph && ph.size) {
        try { photoData = await shrink(ph); img = id + ".jpg"; } catch (e) { return J({ error: "The photo could not be read. Use a valid JPG, PNG or WEBP image." }, 400); }
        ai.status = "review_required"; ai.message = "AI check is not available in the GitHub Pages version; staff must verify the photo.";
      }
      let dup = null;
      if (lat != null) all.forEach(r => {
        if (r.category === cat && !["Resolved", "Closed"].includes(r.status) && r.latitude != null) {
          const d = hav(lat, lon, r.latitude, r.longitude);
          if (d <= 100 && (!dup || d < dup.distance_m)) dup = { id: r.id, distance_m: Math.round(d), status: r.status };
        }
      });
      const status = img ? "Needs review" : "Received";
      const rec = { id, category: cat, description: desc, location: g("location").slice(0, 200), latitude: lat, longitude: lon, reporter_type: rep, image: img, status, department: ROUTES[cat], created_at: now(), ai_status: ai.status, ai_result: JSON.stringify(ai), possible_duplicate_of: dup ? dup.id : "", priority: prio(cat, desc), client_ref: ref };
      try {
        all.push(rec); hist.push({ complaint_id: id, status, changed_at: now() });
        if (photoData) localStorage.setItem(PKEY + id, photoData);
        sv(KEY, all); sv(HKEY, hist);
      } catch (e) { localStorage.removeItem(PKEY + id); return J({ error: "Browser storage is full. Remove the photo or clear old reports." }, 400); }
      return J({ id, status, department: rec.department, priority: rec.priority, ai, possible_duplicate: dup }, 201);
    }
    if ((m = path.match(/^complaints\/([^/]+)\/status$/)) && method === "PATCH") {
      if (!isAdmin()) return J({ error: "Staff sign-in required." }, 401);
      let b = {}; try { b = JSON.parse(init.body); } catch (e) { }
      if (!STATUSES.includes(b.status)) return J({ error: "Invalid status" }, 400);
      const r = all.find(x => x.id === decodeURIComponent(m[1])); if (!r) return J({ error: "Not found" }, 404);
      r.status = b.status; hist.push({ complaint_id: r.id, status: b.status, changed_at: now() }); sv(KEY, all); sv(HKEY, hist);
      return J({ id: r.id, status: b.status });
    }
    if ((m = path.match(/^complaints\/([^/]+)$/)) && method === "GET") {
      const id = decodeURIComponent(m[1]).trim().toUpperCase(), r = all.find(x => x.id === id);
      if (!r) return J({ error: "Complaint not found" }, 404);
      return J({ ...shape(r), history: hist.filter(h => h.complaint_id === id).map(h => ({ status: h.status, changed_at: h.changed_at })) });
    }
    return J({ error: "Not found" }, 404);
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = async function (input, init = {}) {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    const m = url.pathname.match(/\/api\/(.*)$/);
    if (!m || url.origin !== location.origin) return realFetch(input, init);
    return handle(m[1].replace(/\/$/, ""), (init.method || "GET").toUpperCase(), { ...init, _url: url.href });
  };

  // Photo links (staff only) and the photo-export link
  document.addEventListener("click", async e => {
    const a = e.target.closest("a"); if (!a) return;
    const href = a.getAttribute("href") || "";
    if (/uploads\//.test(href)) {
      e.preventDefault();
      if (!isAdmin()) return;
      const id = decodeURIComponent(href.split("uploads/")[1]).replace(/\.\w+$/, "");
      const data = localStorage.getItem(PKEY + id); if (!data) return alert("Photo not found on this device.");
      const w = window.open("", "_blank"); if (w) w.document.write('<img src="' + JSON.parse(data) + '" style="max-width:100%">');
    } else if (/export-photos/.test(href)) {
      e.preventDefault(); alert("Photo export needs the Python server version (not available on GitHub Pages).");
    }
  });
})();
