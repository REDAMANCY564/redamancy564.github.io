"""Chinese compound names for the search boxes: assets/zh-names.json.

Used by the odor predictor, the taste predictor, "find substitutes" of the ingredient finder and the flavor
knowledge base, loaded only when the search text contains Chinese (assets/zh-names.js). Only names already on
the site, in this order (the first source of a name wins):

1. GB 2760 Chinese names in flavor-kb/data/regulatory.json (with SMILES and CAS)
2. Chinese names of the knowledge base compounds (flavor-kb/data/compounds.json)
3. Chinese names already used by the tools (presets, flavor improver palette and reference, ingredient finder library)

No names are translated here. Each entry: [Chinese name, English name, SMILES, CAS, knowledge base id].

    python tools/build_zh_names.py
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load(p):
    return json.loads((ROOT / p).read_text(encoding="utf-8"))


def main():
    out, seen = [], {}

    def add(zh, en, smiles, cas="", kb="", src=""):
        zh = (zh or "").strip()
        if not zh or not smiles:
            return
        if zh in seen:
            e = out[seen[zh]]
            if not e[4] and kb and e[2] == smiles:
                e[4] = kb   # same structure: keep the knowledge base link
            return
        seen[zh] = len(out)
        out.append([zh, en or "", smiles, cas or "", kb or ""])

    # 1. GB 2760: knowledge base ids from the lookup file (matched by the Chinese name)
    kb_of = {}
    for e in load("flavor-kb/data/regulatory-lookup.json")["s"]:
        ids = [x[3] for x in e[6] if len(x) > 3 and x[3]]
        if e[1] and ids:
            kb_of.setdefault(e[1], ids[0])
    reg = load("flavor-kb/data/regulatory.json")["items"]
    n0 = len(out)
    for it in reg:
        add(it[6], it[2], it[3], it[4], kb_of.get(it[6], ""))
    n_reg = len(out) - n0

    # 2. knowledge base
    n0 = len(out)
    for cid, c in load("flavor-kb/data/compounds.json").items():
        if c.get("zh"):
            add(c["zh"], c["name"], c["smiles"], "", cid)
    n_kb = len(out) - n0

    # 3. tools
    n0 = len(out)
    for p in ["odor-predictor/data/presets.json", "taste-predictor/data/presets.json"]:
        for x in load(p):
            add(x.get("name_zh"), x.get("name_en"), x.get("smiles"))
    for x in load("flavor-improver/data/palette.json")["compounds"].values():
        add(x.get("name_zh"), x.get("name_en"), x.get("smiles"), x.get("cas"))

    def walk(o):
        if isinstance(o, dict):
            if o.get("name_zh") and o.get("smiles"):
                add(o["name_zh"], o.get("name_en") or o.get("name"), o["smiles"], o.get("cas"))
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    walk(load("flavor-improver/data/reference.json"))
    lib = load("ingredient-finder/data/library.json")
    for i, zh in (lib.get("names_zh") or {}).items():
        m = lib["molecules"][int(i)]
        add(zh, m[1], m[0], "", m[3])
    n_tools = len(out) - n0

    # names from the tools: knowledge base id of the same SMILES string
    kb_by_smiles = {}
    for e in out:
        if e[4]:
            kb_by_smiles.setdefault(e[2], e[4])
    for cid, c in load("flavor-kb/data/compounds.json").items():
        kb_by_smiles.setdefault(c["smiles"], cid)
    for e in out:
        if not e[4]:
            e[4] = kb_by_smiles.get(e[2], "")

    data = {"source": "Chinese names already on this site: GB 2760 (flavor-kb/data/regulatory.json), "
                      "knowledge base, tools; built by tools/build_zh_names.py",
            "fields": ["zh", "en", "smiles", "cas", "kb"], "names": out}
    (ROOT / "assets/zh-names.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")),
                                               encoding="utf-8")
    print(f"{len(out)} names: GB 2760 {n_reg}, knowledge base {n_kb}, tools {n_tools}; "
          f"with knowledge base id {sum(1 for e in out if e[4])}")


if __name__ == "__main__":
    main()
