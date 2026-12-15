"""Write gcms-interpreter/data/odor-terms-zh.json: Chinese names of the odor terms of the ranking table.

Sources: odor-predictor/model/labels.json (the 138 model descriptors) and training/gcms/odor_terms_zh.txt (all other
terms used by the knowledge base in gcms-interpreter/data/flavor.json). Stops if any term has no Chinese name.
    python training/gcms/build_odor_terms.py
"""
import json, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
labels = json.loads((ROOT / "odor-predictor/model/labels.json").read_text(encoding="utf-8"))
zh = {}
for line in (ROOT / "training/gcms/odor_terms_zh.txt").read_text(encoding="utf-8").splitlines():
    if line and not line.startswith("#"):
        k, v = line.split("=", 1)
        zh[k] = v
zh.update({l["en"]: l["zh"] for l in labels})
used = set()
for c in json.loads((ROOT / "gcms-interpreter/data/flavor.json").read_text(encoding="utf-8"))["compounds"].values():
    used.update([c["d"]] if c.get("d") else c.get("f") or [])
missing = sorted(used - set(zh))
if missing: sys.exit(f"no Chinese name for: {missing}")
out = {k: zh[k] for k in sorted(used)}
(ROOT / "gcms-interpreter/data/odor-terms-zh.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n",
                                                                encoding="utf-8", newline="\n")
print(len(out), "terms")
