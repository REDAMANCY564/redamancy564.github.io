/* Chinese compound names for the search boxes (odor predictor, taste predictor, ingredient finder, knowledge base).
 *
 * assets/zh-names.json (tools/build_zh_names.py) holds the Chinese names already on this site: GB 2760 first,
 * then the knowledge base, then the tools. It is fetched only when the search text contains Chinese.
 *
 * ZhNames.hasChinese(q)            true if q contains a Chinese character
 * ZhNames.lookup(q)                {exact, partial}: the entry whose name equals q, else up to 8 names containing q
 * ZhNames.renderChoices(box, list, onPick)   buttons "Chinese name (English name)" for the partial matches
 * Entry: {zh, en, smiles, cas, kb}
 */
(function () {
  const script = document.currentScript;
  const DATA_URL = new URL("zh-names.json" + new URL(script.src).search, script.src);
  const CJK = /[㐀-鿿]/;
  const MAX = 8;
  // full-width brackets and commas as half-width, no spaces, Latin letters in lower case
  const norm = s => String(s == null ? "" : s).normalize("NFKC").replace(/\s+/g, "").toLowerCase();

  let loading = null;
  function load() {
    if (!loading) {
      loading = fetch(DATA_URL).then(r => {
        if (!r.ok) throw new Error("zh-names.json: " + r.status);
        return r.json();
      }).then(d => d.names.map(e => ({ zh: e[0], en: e[1], smiles: e[2], cas: e[3], kb: e[4], key: norm(e[0]) })));
      loading.catch(() => { loading = null; });
    }
    return loading;
  }

  async function lookup(q) {
    const k = norm(q);
    if (!k) return { exact: null, partial: [] };
    const names = await load();
    const exact = names.find(e => e.key === k) || null;
    if (exact) return { exact, partial: [] };
    const partial = names.filter(e => e.key.includes(k))
      .sort((a, b) => (b.key.startsWith(k) - a.key.startsWith(k)) || a.key.length - b.key.length)
      .slice(0, MAX);
    return { exact: null, partial };
  }

  const label = e => e.zh + (e.en ? " (" + e.en + ")" : "");

  /** Partial matches as buttons; box is emptied and hidden when the list is empty. */
  function renderChoices(box, list, onPick) {
    box.innerHTML = "";
    box.hidden = !list.length;
    if (!list.length) return;
    const p = document.createElement("p");
    p.textContent = I18N.t("zhn.pick", { n: list.length });
    const ul = document.createElement("ul");
    list.forEach(e => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = "linklike";
      b.textContent = label(e);
      b.addEventListener("click", () => { box.hidden = true; box.innerHTML = ""; onPick(e); });
      li.appendChild(b);
      ul.appendChild(li);
    });
    box.append(p, ul);
  }

  window.ZhNames = { hasChinese: q => CJK.test(String(q || "")), lookup, label, renderChoices, load };
})();
