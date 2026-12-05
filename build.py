"""
raw_json/*_sets.json 파일들을 연도 내림차순으로 병합하여
data/sets_all_1996_to_2027.json 및 data/sets.js (window.CSAT_SETS)를 생성합니다.
"""

import json
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
RAW_DIR = BASE_DIR / "raw_json"
DATA_DIR = BASE_DIR / "data"


def main():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    raw_files = sorted(RAW_DIR.glob("*_sets.json"), reverse=True)
    if not raw_files:
        print("raw_json 폴더에 *_sets.json 파일이 없습니다.")
        return

    combined = []
    for f in raw_files:
        items = json.loads(f.read_text(encoding="utf-8"))
        combined.extend(items)

    years = sorted({item["id"].split("_")[1] for item in combined if "_" in item.get("id", "")})
    min_y, max_y = (years[0], years[-1]) if years else ("1996", "2027")

    json_out = DATA_DIR / f"sets_all_{min_y}_to_{max_y}.json"
    json_out.write_text(json.dumps(combined, ensure_ascii=False, indent=2), encoding="utf-8")

    js_out = DATA_DIR / "sets.js"
    js_out.write_text(
        "window.CSAT_SETS = " + json.dumps(combined, ensure_ascii=False, indent=2) + ";\n",
        encoding="utf-8",
    )

    total_q = sum(len(s.get("questions", [])) for s in combined)
    print(f"빌드 완료: {len(raw_files)}개 연도 ({min_y}~{max_y}), {len(combined)}세트, {total_q}문항")
    print(f" - {json_out.relative_to(BASE_DIR)}")
    print(f" - {js_out.relative_to(BASE_DIR)}")


if __name__ == "__main__":
    main()
