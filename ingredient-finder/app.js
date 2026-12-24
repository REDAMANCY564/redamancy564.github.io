/*
 * ingredient-finder page (PLAN-ingredient-finder.md).
 * Mode A: rank library molecules by wanted / unwanted predicted odor descriptors (finder.js).
 * Mode B: substitutes by odor similarity vs structure similarity (next stage).
 * Structures are drawn with RDKit.js (MinimalLib, self-hosted), loaded when the first structure is drawn.
 * Regulatory status (EU, China, US) on every card and the region filter: assets/regulatory.js.
 */
(async function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const VERSION = new URL(document.currentScript.src).search;   // data of a new version bypasses the cache
  const PAGE = 20, MAX_SHOWN = 200, TOP_PRED = 5, FOODS_SHOWN = 3;
  const F = window.FinderCore;

  // RDKit is only needed for drawing structures and for mode B input: loaded on first use
  let rdkit = null;
  const rdkitReady = () => Libs.rdkit().then(m => { rdkit = m; return m; }, err => { console.error(err); throw err; });

  // The library (names, labels) first; the predicted probabilities (0.7 MB) and fingerprints load when a
  // search first needs them, starting at the first interaction with the tool.
  let D, presets;
  try {
    [D, presets] = await Promise.all([
      F.loadLibrary("data/", VERSION),
      fetch("data/presets.json" + VERSION).then(r => r.json()),
      I18N.ready,
    ]);
  } catch (e) {
    console.error(e);
    $("load-status").textContent = I18N.t("load_error");
    return;
  }
  $("load-status").textContent = "";   // the line keeps its height, so nothing below moves

  // ---------- Regulatory status (static file, loaded with the page; the tool works without it) ----------
  const REG = { ready: false, failed: false, region: "", only: null };
  const regBlock = i => REG.ready ? Reg.html(Reg.byLib(i), { compact: true, li: i })
    : '<p class="small muted" style="margin:8px 0 0">' + esc(I18N.t(REG.failed ? "reg.load_failed" : "reg.loading")) + "</p>";
  function setRegion(region) {
    REG.region = region;
    REG.only = region && REG.ready ? new Set(Reg.items.filter(it => Reg.permitted(it, region)).map(it => it.li)) : null;
    A.filters.only = REG.only;
    ["f-reg", "fb-reg"].forEach(id => { $(id).value = region; });
  }
  // "intensity curve" link beside a library molecule's name (matched by CAS when the data are built; assets/intensity.js)
  const curveLink = i => (i >= 0 && Intensity.ready ? Intensity.link(Intensity.byLib(i)) : "");
  Intensity.load().then(() => renderAll(), () => { /* no links without the data */ });
  const regLoad = Reg.load().then(() => { REG.ready = true; setRegion(REG.region); renderAll(); },
    err => { console.error(err); REG.failed = true; ["f-reg", "fb-reg"].forEach(id => { $(id).disabled = true; }); renderAll(); });

  const mb = b => (b / 1e6).toFixed(1);
  let probsPromise = null, fpsPromise = null, probsGot = 0;
  function needProbs() {
    if (!probsPromise) {
      probsPromise = F.loadProbs(D, "data/", VERSION, got => {
        probsGot = got;
        document.querySelectorAll("[data-progress]").forEach(el => { el.textContent = progressText(); });
      }).catch(err => { probsPromise = null; throw err; });
    }
    return probsPromise;
  }
  const needAll = () => Promise.all([needProbs(), fpsPromise || (fpsPromise = F.loadFps(D, "data/", VERSION).catch(err => { fpsPromise = null; throw err; }))]);
  const progressText = () => I18N.t("loading_data", { got: mb(probsGot), total: mb(D.n * D.L) });
  // start the download as soon as the visitor starts using the tool
  ["pointerdown", "focusin", "keydown"].forEach(ev =>
    $("finder").addEventListener(ev, () => { needProbs().catch(() => {}); }, { once: true, passive: true }));

  const labelName = j => I18N.pick(D.lib.labels[j]);
  const labelById = id => D.labelIndex[id];
  const nUnseen = D.lib.molecules.filter(m => m[2] !== 0).length;

  // ---------- Tabs ----------
  function showTab(which) {
    ["a", "b"].forEach(k => {
      $("tab-" + k).setAttribute("aria-selected", String(k === which));
      $("panel-" + k).classList.toggle("hidden", k !== which);
    });
  }
  $("tab-a").addEventListener("click", () => showTab("a"));
  $("tab-b").addEventListener("click", () => showTab("b"));
  showTab(new URLSearchParams(location.search).get("mode") === "b" ? "b" : "a");

  // ---------- Mode A state ----------
  const A = { want: [], avoid: [], addTo: "want", shown: PAGE, filters: { natural: false, unseen: false, only: null } };

  // Training status as small muted text (no colored badge)
  const trainNote = used => '<span class="muted">' + esc(I18N.lang === "zh" ? "（" + I18N.t(used ? "g.train" : "g.unseen") + "）"
    : "(" + I18N.t(used ? "g.train" : "g.unseen") + ")") + "</span>";
  // Predicted descriptors as comma-separated text; bold where bold(j) is true
  const predText = (list, bold) => list.map(([j, p]) => {
    const s = esc(labelName(j)) + " " + Math.round(100 * p) + "%";
    return bold && bold(j) ? "<b>" + s + "</b>" : s;
  }).join(I18N.lang === "zh" ? "、" : ", ");

  function renderPresets() {
    const box = $("presets-a");
    box.querySelectorAll("button").forEach(b => b.remove());
    presets.mode_a.forEach(p => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "linklike";
      b.textContent = I18N.t("preset." + p.id);
      b.addEventListener("click", () => {
        A.want = p.want.map(x => x.slice());
        A.avoid = [];
        A.shown = PAGE;
        // an example shows its result straight away (choosing descriptors by hand does not scroll);
        // runA scrolls once the results are drawn (the first time, after the predictions have loaded)
        A.scrollToResults = true;
        renderA();
      });
      box.appendChild(b);
    });
  }

  function renderLabelList() {
    const q = $("label-filter").value.trim().toLowerCase();
    const used = new Set(A.want.concat(A.avoid).map(x => x[0]));
    const items = D.lib.labels.map((l, j) => ({ l, j }))
      .filter(({ l }) => !used.has(l.id) && (!q || l.id.includes(q) || l.en.toLowerCase().includes(q) || l.zh.includes(q)))
      .sort((a, b) => labelName(a.j).localeCompare(labelName(b.j), I18N.lang === "zh" ? "zh" : "en"));
    $("label-list").innerHTML = items.map(({ l, j }) =>
      '<button type="button" class="chip-btn" data-add="' + esc(l.id) + '">' + esc(labelName(j)) + "</button>").join("");
    $("label-status").textContent = q && !items.length ? I18N.t("a.no_label") : "";
  }
  // descriptors added by hand, newest last (Backspace in the empty filter box removes the newest still selected)
  const added = [];
  function addLabel(id) {
    A[A.addTo].push([id, "high"]);
    added.push([A.addTo, id]);
    A.justAdded = [A.addTo, A[A.addTo].length - 1];   // drawn with the appear animation (renderSel)
    A.shown = PAGE;
    renderA();
    UI.announce(I18N.t("a.added", { name: labelName(labelById(id)) }));
  }
  $("label-list").addEventListener("click", e => {
    const b = e.target.closest("[data-add]");
    if (!b) return;
    addLabel(b.dataset.add);
  });
  $("label-filter").addEventListener("input", renderLabelList);
  // Enter: add the first descriptor of the filtered list to the chosen column (wanted / unwanted)
  // Backspace in the empty box: remove the descriptor added last
  $("label-filter").addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      const first = $("label-list").querySelector("[data-add]");
      if (!$("label-filter").value.trim()) return;
      if (!first) { $("label-status").textContent = I18N.t("a.no_label"); return; }
      $("label-filter").value = "";
      addLabel(first.dataset.add);
    } else if (e.key === "Backspace" && !$("label-filter").value && !e.isComposing) {
      while (added.length) {
        const [kind, id] = added.pop();
        const k = A[kind].findIndex(x => x[0] === id);
        if (k < 0) continue;   // already removed in another way
        A[kind].splice(k, 1);
        A.shown = PAGE;
        renderA();
        UI.announce(I18N.t("a.removed", { name: labelName(labelById(id)) }));
        break;
      }
    }
  });
  ["want", "avoid"].forEach(k => $("add-" + k).addEventListener("click", () => {
    A.addTo = k;
    $("add-want").setAttribute("aria-pressed", String(k === "want"));
    $("add-avoid").setAttribute("aria-pressed", String(k === "avoid"));
  }));

  function renderSel(kind) {
    const list = A[kind];
    $(kind + "-list").innerHTML = !list.length ? '<span class="small muted">' + esc(I18N.t("a.none_selected")) + "</span>"
      : list.map(([id, w], k) => '<span class="sel-item' + (kind === "avoid" ? " avoid" : "") +
        (A.justAdded && A.justAdded[0] === kind && A.justAdded[1] === k ? " sel-new" : "") + '">' + esc(labelName(labelById(id))) +
        ' <select data-w="' + kind + ":" + k + '" aria-label="weight">' +
        ["high", "mid", "low"].map(x => '<option value="' + x + '"' + (x === w ? " selected" : "") + ">" + esc(I18N.t("w." + x)) + "</option>").join("") +
        '</select><button type="button" class="x" data-rm="' + kind + ":" + k + '" aria-label="' + esc(I18N.t("a.remove")) + '">×</button></span>').join("");
  }
  ["want-list", "avoid-list"].forEach(id => {
    $(id).addEventListener("change", e => {
      const s = e.target.closest("[data-w]");
      if (!s) return;
      const [kind, k] = s.dataset.w.split(":");
      A[kind][+k][1] = s.value;
      runA();
    });
    $(id).addEventListener("click", e => {
      const b = e.target.closest("[data-rm]");
      if (!b) return;
      const [kind, k] = b.dataset.rm.split(":");
      A[kind].splice(+k, 1);
      A.shown = PAGE;
      renderA();
    });
  });
  $("clear-sel").addEventListener("click", () => { A.want = []; A.avoid = []; A.shown = PAGE; renderA(); });
  ["natural", "unseen"].forEach(k => $("f-" + k).addEventListener("change", e => {
    A.filters[k] = e.target.checked;
    A.shown = PAGE;
    runA();
  }));
  // region filter, shared by both modes (only molecules listed in the chosen region's list)
  ["f-reg", "fb-reg"].forEach(id => $(id).addEventListener("change", e => {
    setRegion(e.target.value);
    A.shown = PAGE;
    regLoad.then(() => { runA(); if (B.query) { computeB(); renderB(); } });
  }));
  $("a-more").addEventListener("click", () => { A.shown = Math.min(MAX_SHOWN, A.shown + PAGE); runA(); });

  // ---------- Results ----------
  const svgCache = new Map();
  function drawInto(el, smiles, big) {
    const key = (big ? "L:" : "S:") + smiles;
    if (svgCache.has(key)) { el.innerHTML = svgCache.get(key); return; }
    if (!rdkit) { el.textContent = I18N.t("r.drawing"); rdkitReady().then(() => drawInto(el, smiles, big), () => { el.textContent = I18N.t("r.no_draw"); }); return; }
    let svg = null;
    const mol = rdkit.get_mol(smiles);
    if (mol) {
      const size = big ? { width: 280, height: 210, bondLineWidth: 1.6 } : { width: 120, height: 90, bondLineWidth: 1.2 };
      try { svg = mol.get_svg_with_highlights(JSON.stringify(Object.assign(size, { clearBackground: false, addStereoAnnotation: false }))); }
      finally { mol.delete(); }
    }
    if (svg) svgCache.set(key, svg);
    el.innerHTML = svg || esc(I18N.t("r.no_draw"));
  }

  /**
   * "Occurs in: a, b, c and n more", each food with its source mark (F FlavorDB2, Fo FooDB, A author's data,
   * K key flavor compound of that food); foods where it is a key flavor compound come first.
   */
  function foodLine(m) {
    if (!m.foods.length) return '<span class="muted">' + esc(I18N.t("r.no_foods")) + "</span>";
    const mark = code => [[1, "F", "src.flavordb"], [2, "Fo", "src.foodb"], [4, "A", "src.author"], [8, "K", "src.key"]].filter(([b]) => code & b);
    const one = (name, zh, code) => {
      const ms = mark(code);
      return esc(I18N.lang === "zh" && zh ? zh : name) + '<sup class="fsrc" title="' + esc(I18N.t("r.food_src") + ms.map(x => I18N.t(x[2])).join("; ")) + '">' +
        ms.map(x => x[1]).join("·") + "</sup>";
    };
    const order = m.foods.map((n, j) => j).sort((a, b) => (m.foodSrc[b] & 8) - (m.foodSrc[a] & 8) || a - b);
    return esc(I18N.t("r.foods")) + ": " + order.slice(0, FOODS_SHOWN).map(j => one(m.foods[j], m.foodsZh[j], m.foodSrc[j])).join(", ") +
      (m.foods.length > FOODS_SHOWN ? " " + esc(I18N.t("r.foods_more", { n: m.foods.length })) : "") +
      (m.kb ? ' <a class="small" href="../flavor-kb/?compound=' + encodeURIComponent(m.kb) + '" target="_blank" rel="noopener">' + esc(I18N.t("r.food_all")) + "</a>" : "");
  }

  function resultCard(rank, hit, wantIds) {
    const m = F.molecule(D, hit.index);
    const top = F.topLabels(D, hit.index, TOP_PRED);
    const foods = foodLine(m);
    const badge = trainNote(m.group === 0);
    return '<div class="card res"><div class="svg" data-smiles="' + esc(m.smiles) + '"></div><div>' +
      '<p class="small muted" style="margin:0">' + esc(I18N.t("r.rank", { n: rank })) + " · " + esc(I18N.t("r.score")) + " <b>" + (100 * hit.score).toFixed(1) + "</b> " + badge + "</p>" +
      '<p class="name">' + esc(molName(hit.index)) + curveLink(hit.index) + "</p>" +
      (m.name ? '<p class="smi mono">' + esc(m.smiles) + "</p>" : "") +
      '<div class="meta"><span class="muted">' + esc(I18N.t("r.top")) + '</span><div class="preds">' +
      predText(top, j => wantIds.has(D.lib.labels[j].id)) +
      "</div>" + foods + "</div></div>" + regBlock(hit.index) + "</div>";
  }

  const LOW_SCORE = 0.1;

  function runA() {
    if (!A.want.length) {
      $("a-summary").textContent = I18N.t("a.need_want"); I18N.nobr($("a-summary"));
      $("a-results").innerHTML = "";
      $("a-low").classList.add("hidden");
      $("a-more").classList.add("hidden");
      return;
    }
    if (!D.probs) {
      $("a-summary").innerHTML = '<span data-progress>' + esc(progressText()) + "</span>";
      needProbs().then(runA, err => { console.error(err); $("a-summary").textContent = I18N.t("load_error"); });
      return;
    }
    const hits = F.scoreA(D, A.want, A.avoid, A.filters);
    const shown = Math.min(A.shown, hits.length);
    $("a-summary").textContent = I18N.t("a.summary", { n: hits.length, shown }); I18N.nobr($("a-summary"));
    // best score below 10 (of 100): no molecule has all the wanted descriptors
    $("a-low").classList.toggle("hidden", !(hits.length && hits[0].score < LOW_SCORE));
    const wantIds = new Set(A.want.map(x => x[0]));
    $("a-results").innerHTML = hits.slice(0, shown).map((h, k) => resultCard(k + 1, h, wantIds)).join("");
    $("a-results").querySelectorAll(".svg").forEach(el => drawInto(el, el.dataset.smiles));
    $("a-more").classList.toggle("hidden", shown >= hits.length || shown >= MAX_SHOWN);
    if (A.scrollToResults) {
      A.scrollToResults = false;
      $("a-summary").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function renderA() {
    renderPresets();
    renderLabelList();
    renderSel("want");
    renderSel("avoid");
    A.justAdded = null;
    $("f-unseen-label").title = I18N.t("f.unseen_help", { n: nUnseen });
    runA();
  }

  // ---------- Mode B: substitutes ----------
  const HI_COLOR = "#c2410c";   // = --hi in style.css
  const B = { query: null, result: null, open: new Set(), preset: null, suggest: [], active: -1 };
  // Molecule name: merged stereoisomers have a generic name and a Chinese name (library.json
  // names_zh, training/knowledge/apply_stereo_names.py), shown first on the Chinese page
  const molName = i => {
    const m = D.lib.molecules[i], zh = (D.lib.names_zh || {})[i];
    return I18N.lang === "zh" && zh ? zh + " (" + m[1] + ")" : m[1] || m[0];
  };
  // also found by the Chinese name and the former isomer name of merged stereoisomers
  const nameIndex = D.lib.molecules.map((m, i) => ({ i, name: (m[1] || "").toLowerCase(), smiles: m[0],
    alt: [(D.lib.names_zh || {})[i], (D.lib.names_old || {})[i]].filter(Boolean).join(" | ").toLowerCase() }));
  let engine = null;   // {spec, session} for SMILES input, loaded on first use

  function renderPresetsB() {
    const box = $("presets-b");
    box.querySelectorAll("button").forEach(b => b.remove());
    presets.mode_b.forEach(p => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "linklike" + (B.preset === p.id ? " on" : "");
      b.textContent = I18N.t("presetb." + p.id);
      b.addEventListener("click", () => { B.preset = p.id; $("b-input").value = D.lib.molecules[p.index][1]; queryLibrary(p.index); });
      box.appendChild(b);
    });
    $("b-bg").classList.toggle("hidden", !B.preset);
    if (B.preset) {
      $("b-bg-text").textContent = I18N.t("bg." + B.preset);
      $("b-bg-src").innerHTML = I18N.t("src." + B.preset);   // own trusted strings (links)
    }
  }

  function setStatusB(key, vars, isError) {
    $("b-status").textContent = key ? I18N.t(key, vars) : "";
    $("b-status").classList.toggle("error", !!isError);
  }

  // name suggestions from the library
  function suggest() {
    const q = $("b-input").value.trim().toLowerCase();
    B.suggest = q.length < 2 ? [] : nameIndex.filter(x => x.name.includes(q) || x.alt.includes(q) || x.smiles === $("b-input").value.trim())
      .sort((a, b) => (b.name.startsWith(q) - a.name.startsWith(q)) || a.name.length - b.name.length).slice(0, 8);
    B.active = -1;
    renderSuggest();
  }
  function renderSuggest() {
    const box = $("b-suggest");
    box.classList.toggle("hidden", !B.suggest.length);
    $("b-input").setAttribute("aria-expanded", String(!!B.suggest.length));
    box.innerHTML = B.suggest.map((x, k) => '<button type="button" role="option" data-pick="' + x.i + '" class="' + (k === B.active ? "active" : "") + '">' +
      esc(molName(x.i)) + '<span class="smi mono">' + esc(x.smiles) + "</span></button>").join("");
  }
  $("b-input").addEventListener("input", suggest);
  $("b-input").addEventListener("keydown", e => {
    if (!B.suggest.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      B.active = (B.active + (e.key === "ArrowDown" ? 1 : -1) + B.suggest.length) % B.suggest.length;
      renderSuggest();
    } else if (e.key === "Escape") { B.suggest = []; renderSuggest(); }
  });
  $("b-suggest").addEventListener("click", e => {
    const b = e.target.closest("[data-pick]");
    if (!b) return;
    B.preset = null;
    $("b-input").value = D.lib.molecules[+b.dataset.pick][1] || D.lib.molecules[+b.dataset.pick][0];
    queryLibrary(+b.dataset.pick);
  });
  document.addEventListener("click", e => { if (!e.target.closest("#b-form")) { B.suggest = []; renderSuggest(); } });

  $("b-form").addEventListener("submit", async e => {
    e.preventDefault();
    const q = $("b-input").value.trim();
    ZhNames.renderChoices($("b-choices"), [], null);
    if (!q) return;
    B.preset = null;
    if (B.active >= 0 && B.suggest[B.active]) return queryLibrary(B.suggest[B.active].i);
    const exact = nameIndex.find(x => x.name === q.toLowerCase() || x.smiles === q);
    if (exact) return queryLibrary(exact.i);
    // Chinese names already on this site (assets/zh-names.js): its structure, matched to the library by querySmiles
    if (ZhNames.hasChinese(q)) {
      B.suggest = [];
      renderSuggest();
      setStatusB("zhn.loading", { q });
      let r = null;
      try { r = await ZhNames.lookup(q); } catch (err) { console.error(err); }
      if (r && r.exact) return querySmiles(r.exact.smiles);
      if (r && r.partial.length) {
        setStatusB("zhn.pick_status");
        ZhNames.renderChoices($("b-choices"), r.partial, e => { $("b-input").value = e.zh; querySmiles(e.smiles); });
        return;
      }
      setStatusB("b.not_found", { q }, true);
      return;
    }
    await querySmiles(q);
  });

  async function queryLibrary(i) {
    ZhNames.renderChoices($("b-choices"), [], null);
    if (!D.probs || !D.bits) {
      setStatusB("loading_data", { got: mb(probsGot), total: mb(D.n * D.L) });
      $("b-status").setAttribute("data-progress", "");
      try { await needAll(); } catch (err) { console.error(err); setStatusB("load_error", null, true); return; }
      finally { $("b-status").removeAttribute("data-progress"); }
    }
    B.suggest = [];
    renderSuggest();
    setStatusB(null);
    B.query = { index: i, smiles: D.lib.molecules[i][0], name: D.lib.molecules[i][1], vec: F.vector(D, i), bits: F.fpBits(D, i), note: null };
    computeB();
    B.open = new Set();
    renderB();
    $("b-out").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** SMILES not in the library: RDKit.js fingerprint + the odor-predictor model in the browser. */
  async function querySmiles(q) {
    if (!D.probs || !D.bits) {
      setStatusB("loading_data", { got: mb(probsGot), total: mb(D.n * D.L) });
      $("b-status").setAttribute("data-progress", "");
      try { await needAll(); } catch (err) { console.error(err); setStatusB("load_error", null, true); return; }
      finally { $("b-status").removeAttribute("data-progress"); }
    }
    B.suggest = [];
    renderSuggest();
    $("b-go").disabled = true;
    try {
      setStatusB("b.loading_model");
      let rd;
      try { rd = await rdkitReady(); } catch (err) { setStatusB("b.need_rdkit", null, true); return; }
      const probe = rd.get_mol(q);
      const valid = probe && probe.is_valid();
      if (probe) probe.delete();
      if (!valid || /\s/.test(q)) { setStatusB(/[a-z]{3,}/i.test(q) && !/[=#()\[\]]/.test(q) ? "b.not_found" : "b.invalid", { q }, true); return; }
      if (!engine) {
        const spec = await fetch("../odor-predictor/model/feature_spec.json" + VERSION).then(r => r.json());
        engine = { spec, session: await OdorEngine.loadModel("../odor-predictor/model/" + spec.model_file) };
      }
      setStatusB("b.computing");
      const { mol, fragmentsRemoved } = OdorEngine.parseLargestFragment(rd, q);
      let smiles, bits, probs;
      try {
        smiles = mol.get_smiles();
        bits = F.bitsFromString(mol.get_morgan_fp(JSON.stringify({ radius: 2, nBits: 2048 })));
        probs = await OdorEngine.predict(engine.session, OdorEngine.featurizeMol(mol, engine.spec), engine.spec);
      } finally { mol.delete(); }
      // same structure already in the library (identical fingerprint and canonical SMILES): use its data
      const libHit = D.lib.molecules.findIndex((m, i) => F.tanimoto(bits, F.fpBits(D, i)) === 1 && canonicalIs(rd, m[0], smiles));
      if (libHit >= 0) {
        queryLibrary(libHit);
        setStatusB("b.query_lib_match");
        return;
      }
      B.query = { index: -1, smiles, name: null, vec: Float64Array.from(probs), bits, note: fragmentsRemoved ? "b.fragments" : null };
      computeB();
      B.open = new Set();
      setStatusB(null);
      renderB();
      $("b-out").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) {
      console.error(err);
      const code = err && err.code;
      setStatusB(code === "too_many_atoms" ? "b.too_big" : code === "unsupported_element" ? "b.unsupported" : "b.invalid",
        { q, n: engine ? engine.spec.max_atoms : 64 }, true);
    } finally {
      $("b-go").disabled = false;
    }
  }
  // the 20 most odor-similar molecules, only among those permitted in the chosen region (if any)
  function computeB() {
    B.result = F.neighbours(D, B.query.vec, B.query.bits, B.query.index, REG.only ? { keep: i => REG.only.has(i) } : undefined);
  }
  function canonicalIs(rd, libSmiles, smiles) {
    const m = rd.get_mol(libSmiles);
    if (!m) return false;
    try { return m.get_smiles() === smiles; } finally { m.delete(); }
  }

  function scatterSvg(res, exclude) {
    const W = 560, H = 370, l = 58, r = 14, t = 12, b = 52;
    const x = v => l + v * (W - l - r), y = v => t + (1 - v) * (H - t - b);
    const thr = D.lib.odor_threshold, tmax = D.lib.tanimoto_max_for_highlight;
    const top = new Map(res.top.map(h => [h.index, h]));
    let s = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(I18N.t("b.scatter_title")) + '">';
    s += '<rect x="' + x(0) + '" y="' + y(1) + '" width="' + (x(tmax) - x(0)) + '" height="' + (y(thr) - y(1)) + '" fill="' + HI_COLOR + '" fill-opacity=".08"/>';
    for (let v = 0; v <= 1.0001; v += 0.2) {
      s += '<line x1="' + x(0) + '" x2="' + x(1) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="var(--border)"/>' +
        '<text x="' + (l - 6) + '" y="' + (y(v) + 4) + '" font-size="13" text-anchor="end" fill="var(--muted)">' + v.toFixed(1) + "</text>" +
        '<text x="' + x(v) + '" y="' + (H - b + 18) + '" font-size="13" text-anchor="middle" fill="var(--muted)">' + v.toFixed(1) + "</text>";
    }
    s += '<line x1="' + x(0) + '" x2="' + x(1) + '" y1="' + y(thr) + '" y2="' + y(thr) + '" stroke="' + HI_COLOR + '" stroke-dasharray="4 3"/>' +
      '<line x1="' + x(tmax) + '" x2="' + x(tmax) + '" y1="' + y(0) + '" y2="' + y(1) + '" stroke="' + HI_COLOR + '" stroke-dasharray="4 3"/>';
    let pts = "";
    for (let i = 0; i < D.n; i++) {
      if (i === exclude || top.has(i)) continue;
      pts += '<circle cx="' + x(res.struct[i]).toFixed(1) + '" cy="' + y(Math.max(0, res.odor[i])).toFixed(1) + '" r="1.6"/>';
    }
    s += '<g fill="var(--muted)" fill-opacity=".28">' + pts + "</g>";
    res.top.slice().reverse().forEach(h => {
      const nm = D.lib.molecules[h.index][1] || D.lib.molecules[h.index][0];
      s += '<circle cx="' + x(h.tanimoto).toFixed(1) + '" cy="' + y(h.odor).toFixed(1) + '" r="' + (h.highlight ? 6 : 4.5) + '" fill="' + (h.highlight ? HI_COLOR : "var(--accent)") +
        '" stroke="#fff" stroke-width="1"><title>' + esc(nm + " · " + I18N.t("b.odor") + " " + h.odor.toFixed(3) + " · " + I18N.t("b.struct") + " " + h.tanimoto.toFixed(2)) + "</title></circle>";
    });
    s += '<text x="' + ((l + W - r) / 2) + '" y="' + (H - 6) + '" font-size="15" text-anchor="middle" fill="var(--text)">' + esc(I18N.t("b.axis_x")) + "</text>" +
      '<text transform="translate(14 ' + ((t + H - b) / 2) + ') rotate(-90)" font-size="15" text-anchor="middle" fill="var(--text)">' + esc(I18N.t("b.axis_y")) + "</text>";
    return s + "</svg>";
  }

  /** Two-series radar: dims = union of each molecule's top 6 descriptors; scale 0 to the larger value, rounded up to 20%. */
  function radarSvg(qv, cv, qName, cName) {
    const dims = [...new Set(F.topLabelsOf(qv, 6).concat(F.topLabelsOf(cv, 6)).map(x => x[0]))];
    const top = Math.max(0.2, Math.ceil(5 * Math.max(...dims.map(j => Math.max(qv[j], cv[j]))) - 1e-9) / 5);
    const n = dims.length, size = 320, c = size / 2, rad = c - 70;
    const pt = (k, f) => { const a = -Math.PI / 2 + (2 * Math.PI * k) / n; return [c + rad * f * Math.cos(a), c + rad * f * Math.sin(a)]; };
    const poly = v => dims.map((j, k) => pt(k, v[j] / top).map(z => z.toFixed(1)).join(",")).join(" ");
    let s = '<svg viewBox="0 0 ' + size + " " + size + '" role="img">';
    for (let g = 1; g <= 4; g++) s += '<polygon points="' + dims.map((_, k) => pt(k, g / 4).join(",")).join(" ") + '" fill="none" stroke="var(--border)"/>';
    dims.forEach((j, k) => {
      const [lx, ly] = pt(k, 1.14);
      s += '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" font-size="11" text-anchor="' + (Math.abs(lx - c) < 4 ? "middle" : lx > c ? "start" : "end") +
        '" dominant-baseline="middle" fill="var(--text)">' + esc(labelName(j)) + "</text>";
    });
    s += '<polygon points="' + poly(qv) + '" fill="var(--accent)" fill-opacity=".18" stroke="var(--accent)" stroke-width="2"/>';
    s += '<polygon points="' + poly(cv) + '" fill="' + HI_COLOR + '" fill-opacity=".14" stroke="' + HI_COLOR + '" stroke-width="2" stroke-dasharray="5 3"/>';
    return s + '</svg><div class="legend small"><span><i style="background:var(--accent)"></i>' + esc(qName) + '</span><span><i style="background:' + HI_COLOR + '"></i>' +
      esc(cName) + '</span></div><p class="small muted" style="margin:4px 0 0">' + esc(I18N.t("b.radar_note", { max: Math.round(100 * top) })) + "</p>";
  }

  function renderB() {
    renderPresetsB();
    const out = $("b-out");
    out.classList.toggle("hidden", !B.query);
    if (!B.query) return;
    const q = B.query, res = B.result;
    // library molecule: same name as in the result cards (Chinese name first on the Chinese page)
    const qName = q.index >= 0 ? molName(q.index) : q.name || I18N.t("b.query_new");
    const top = F.topLabelsOf(q.vec, TOP_PRED);
    const qBadge = q.index < 0 ? "" : " " + trainNote(D.lib.molecules[q.index][2] === 0);
    $("b-query").innerHTML = '<h3 style="margin-top:0">' + esc(I18N.t("b.query")) + '</h3><div class="qsvg svg" data-smiles="' + esc(q.smiles) + '" data-big="1"></div>' +
      '<p class="name" style="font-weight:700;margin:6px 0 0">' + esc(qName) + curveLink(q.index) + qBadge + '</p><p class="smi mono small muted" style="word-break:break-all;margin:2px 0 6px">' + esc(q.smiles) + "</p>" +
      '<div class="preds">' + predText(top) + "</div>" +
      (q.note ? '<p class="small muted">' + esc(I18N.t(q.note)) + "</p>" : "") +
      (q.index >= 0 ? regBlock(q.index) : "");
    drawInto($("b-query").querySelector(".svg"), q.smiles, true);
    $("b-scatter").innerHTML = scatterSvg(res, q.index);
    $("b-legend").innerHTML = '<span><i style="background:var(--muted);opacity:.4"></i>' + esc(I18N.t("b.legend_all")) + '</span><span><i style="background:var(--accent)"></i>' +
      esc(I18N.t("b.legend_top")) + '</span><span><i style="background:' + HI_COLOR + '"></i>' + esc(I18N.t("b.legend_hi")) + "</span>";
    const thr = D.lib.odor_threshold.toFixed(3);
    $("b-rule").textContent = I18N.t("b.rule", { thr });
    const nHi = res.top.filter(h => h.highlight).length;
    $("b-hi-summary").textContent = (nHi ? I18N.t("b.hi_count", { n: nHi }) : I18N.t("b.hi_none", { thr })) +
      (REG.only ? " " + I18N.t("b.reg_note", { region: I18N.t("f.reg." + REG.region) }) : "");
    $("b-results").innerHTML = res.top.map((h, k) => {
      const m = F.molecule(D, h.index);
      const preds = F.topLabels(D, h.index, TOP_PRED);
      const foods = foodLine(m);
      const badge = trainNote(m.group === 0);
      const open = B.open.has(h.index);
      return '<div class="card res' + (h.highlight ? " hi" : "") + '"><div class="svg" data-smiles="' + esc(m.smiles) + '"></div><div>' +
        '<p class="small muted" style="margin:0">' + esc(I18N.t("r.rank", { n: k + 1 })) + " · " + esc(I18N.t("b.odor")) + " <b>" + h.odor.toFixed(3) + "</b> · " +
        esc(I18N.t("b.struct")) + " <b>" + h.tanimoto.toFixed(2) + "</b></p>" +
        (h.highlight ? '<span class="hi-text">' + esc(I18N.t("b.hi_badge")) + "</span> " : "") + badge +
        '<p class="name">' + esc(molName(h.index)) + curveLink(h.index) + "</p>" + (m.name ? '<p class="smi mono">' + esc(m.smiles) + "</p>" : "") +
        '<div class="meta"><div class="preds">' + predText(preds) + "</div>" + foods +
        '<div><button type="button" class="linklike small" data-cmp="' + h.index + '" style="margin-top:6px">' + esc(I18N.t(open ? "b.compare_hide" : "b.compare")) + "</button></div>" +
        "</div></div>" + regBlock(h.index) +
        (open ? '<div class="radar">' + radarSvg(q.vec, F.vector(D, h.index), qName, molName(h.index)) + "</div>" : "") + "</div>";
    }).join("");
    $("b-results").querySelectorAll(".svg").forEach(el => drawInto(el, el.dataset.smiles));
  }
  $("b-results").addEventListener("click", e => {
    const b = e.target.closest("[data-cmp]");
    if (!b) return;
    const i = +b.dataset.cmp;
    if (B.open.has(i)) B.open.delete(i); else B.open.add(i);
    renderB();
  });

  // deep link from other pages: ?mode=b&smiles=... (stage 6)
  const linkSmiles = new URLSearchParams(location.search).get("smiles");
  if (linkSmiles) {
    $("b-input").value = linkSmiles;
    const hit = nameIndex.find(x => x.smiles === linkSmiles);
    if (hit) queryLibrary(hit.i); else querySmiles(linkSmiles);
  }

  function renderAll() { renderA(); renderB(); }
  renderAll();
  I18N.onChange(renderAll);
  window.__finder = { D, A, B, REG, runA, queryLibrary, querySmiles, setRegion, regLoad };   // tests and checks
})();
