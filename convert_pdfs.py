"""
수능 국어(비문학/독서) 기출 PDF → 성인 문해력 트레이너 JSON 일괄 자동 변환 스크립트
- pdfs/ 폴더에 연도별 문제지·정답 PDF를 넣어두면 연도(예: 1995, 2019)별로 자동 묶음 처리
- 한글 파일명 인코딩 오류(ascii codec) 방지: 바이너리 스트림 + 영문 임시 이름으로 업로드
- 속도 최적화: '화법과작문' 중복 제외 + 별도 '정답' PDF가 있으면 용량이 큰 '해설' PDF 자동 제외
- 실시간 경과 시간 표시 (AI가 PDF를 읽는 대기 시간에도 초 단위로 표시) + 타임아웃 자동 재시도
- 이미 raw_json/{연도}_sets.json이 있으면 자동 건너뛰기 (중단 후 재실행 가능)
- 변환 완료 후 build.py를 자동 실행해 data/sets.js 갱신
"""

import json
import os
import re
import subprocess
import sys
import threading
import time
from collections import defaultdict
from pathlib import Path

from google import genai
from google.genai import types

# === 설정 ===
PDF_DIR = Path("pdfs")          # 문제지·정답 PDF를 모아두는 폴더
RAW_DIR = Path("raw_json")      # 변환된 JSON이 저장되는 폴더
MODEL_NAME = "gemini-3.8-flash" # PDF 인식 + 구조화 JSON 출력에 최적화
SLEEP_SEC = 4                   # 속도 제한(RPM) 방지용 대기 시간
TIMEOUT_MS = 180_000            # 요청당 최대 대기 시간 (180초, 초과 시 자동 재시도)

SYSTEM_PROMPT = """당신은 대한민국 수능 국어(비문학/독서) 기출문제를 성인 문해력 훈련용 JSON 데이터로 변환하는 전문가입니다.
첨부된 해당 연도의 수능 문제지 PDF와 정답표 PDF를 분석하여, **비문학(독서) 지문 세트만** 추출해 JSON 배열로 출력하세요.

[제외 대상]
- 듣기, 화법/작문, 언어와매체(문법/매체), 문법 단독 문항, 현대시/고전시가/현대소설/고전소설/극/수필(문학) 지문은 제외합니다.
- 그림이나 도표가 없으면 풀 수 없는 문항은 제외합니다.

[필수 출력 JSON 스키마 (배열 형태)]
[
  {
    "id": "CSAT_YYYY_01",
    "source": "YYYY학년도 수능 독서 [문항번호범위]",
    "domain": "인문·철학 | 사회·경제 | 법·사회 | 과학·물리 | 과학·생명 | 기술·화학 | 예술·미술 | 언어·음운 등",
    "title": "지문의 핵심 주제를 요약한 제목",
    "tier": 1 또는 2 또는 3 (1: 입문, 2: 표준, 3: 고난도),
    "qa_cards": [
      {
        "q": "지문 정독 후 스스로 점검할 핵심 이해 질문 (2~3개)",
        "a": "지문 내용에 근거한 명쾌한 답변",
        "evidence_idx": ["1-2", "2-3"]
      }
    ],
    "passage_guide": {
      "summary": "지문 전체 2~3문장 핵심 요약",
      "structure": ["1문단: ...", "2문단: ..."],
      "keywords": [
        { "term": "핵심 용어", "desc": "쉬운 풀이" }
      ],
      "takeaway": "성인 독자가 실생활/업무에 적용할 수 있는 문해력 인사이트 1문장"
    },
    "passage": [
      {
        "paragraph": 1,
        "sentences": [
          { "idx": "1-1", "text": "원문 첫 문장 그대로" },
          { "idx": "1-2", "text": "원문 둘째 문장 그대로" }
        ]
      }
    ],
    "questions": [
      {
        "q_num": 16,
        "skill_level": "Lv.1 | Lv.2 | Lv.3",
        "q_type": "세부 정보 확인 | 개념 비교·대조 | 구체적 사례 적용 등",
        "prompt": "실제 기출 발문 그대로",
        "box_text": "<보기>가 있을 때만 문자열로 포함, 없으면 생략",
        "choices": [
          { "num": 1, "text": "선택지 1 원문", "trap_tag": "정답이면 null, 오답이면 '세부 정보 놓침', '개념 혼동', '조건 뒤집기' 등 함정 유형" },
          { "num": 2, "text": "선택지 2 원문", "trap_tag": null }
        ],
        "answer": 2,
        "evidence_idx": ["1-1", "2-3"],
        "explanation": "정답표와 지문에 근거한 명쾌한 해설"
      }
    ]
  }
]

[엄격한 규칙]
1. 지문과 발문, <보기>, 선택지는 요약하거나 바꾸지 말고 **PDF 원문 그대로** 옮기세요.
2. 모든 `evidence_idx` 값은 반드시 해당 세트의 `passage`에 실제로 존재하는 `idx`("문단번호-문장번호")여야 합니다.
3. `answer`는 반드시 정답표 PDF와 대조해 정확한 숫자(1~5)로 기입하고, 정답 선택지의 `trap_tag`는 반드시 `null`로 두세요.
4. 순수 JSON 배열만 출력하세요.
"""


def group_pdfs_by_year(pdf_dir: Path) -> dict[str, list[Path]]:
    groups: dict[str, list[Path]] = defaultdict(list)
    for path in sorted(pdf_dir.glob("*.pdf")):
        match = re.search(r"(19|20)\d{2}", path.name)
        if match:
            groups[match.group(0)].append(path)
        else:
            print(f"  [건너뜀] 파일명에서 연도(4자리)를 찾을 수 없음: {path.name}")

    cleaned: dict[str, list[Path]] = {}
    for year, paths in sorted(groups.items(), reverse=True):
        # 1) '언어와매체'와 '화법과작문'이 같이 있으면 '화법과작문' 제외 (독서 공통 동일)
        if any("언어와매체" in p.name or "언매" in p.name for p in paths):
            paths = [p for p in paths if "화법과작문" not in p.name and "화작" not in p.name]

        # 2) 별도의 '정답' PDF가 있으면 용량이 큰 '해설' PDF 제외 (처리 속도 대폭 향상)
        has_pure_answer = any("정답" in p.name and "해설" not in p.name for p in paths)
        if has_pure_answer:
            paths = [p for p in paths if "해설" not in p.name]

        cleaned[year] = paths
    return cleaned


def convert_year(client: genai.Client, year: str, pdf_paths: list[Path]) -> list[dict]:
    uploaded_files = []
    try:
        for idx, p in enumerate(pdf_paths, 1):
            print(f"    - 업로드 중 ({idx}/{len(pdf_paths)}): {p.name}", flush=True)
            with p.open("rb") as f:
                uf = client.files.upload(
                    file=f,
                    config=types.UploadFileConfig(
                        mime_type="application/pdf",
                        display_name=f"csat_{year}_{idx}.pdf",
                    ),
                )
            uploaded_files.append(uf)

        prompt = (
            f"{year}학년도 수능 국어 문제지 및 정답표 PDF입니다. "
            f"규칙에 따라 모든 비문학(독서) 지문 세트를 JSON 배열로 추출하세요. "
            f"세트 ID는 CSAT_{year}_01, CSAT_{year}_02 순서로 부여하세요."
        )

        max_retries = 4
        for attempt in range(1, max_retries + 1):
            stop_timer = threading.Event()
            start_t = time.time()
            state = {"chars": 0}

            def heartbeat():
                while not stop_timer.wait(1.0):
                    elapsed = int(time.time() - start_t)
                    if state["chars"] == 0:
                        print(f"\r    ⏳ AI가 PDF 읽고 분석 중... ({elapsed}초 경과)", end="", flush=True)
                    else:
                        print(f"\r    ⏳ JSON 생성 중... {state['chars']:,}자 수신 ({elapsed}초 경과)", end="", flush=True)

            timer_thread = threading.Thread(target=heartbeat, daemon=True)
            timer_thread.start()

            try:
                chunks = []
                stream = client.models.generate_content_stream(
                    model=MODEL_NAME,
                    contents=[*uploaded_files, prompt],
                    config=types.GenerateContentConfig(
                        system_instruction=SYSTEM_PROMPT,
                        response_mime_type="application/json",
                        temperature=0.1,
                    ),
                )
                for chunk in stream:
                    if chunk.text:
                        chunks.append(chunk.text)
                        state["chars"] += len(chunk.text)

                stop_timer.set()
                timer_thread.join(timeout=1.0)
                elapsed = int(time.time() - start_t)
                print(f"\r    ✅ 생성 완료: {state['chars']:,}자 수신 ({elapsed}초 소요)        ", flush=True)

                full_text = "".join(chunks)
                data = json.loads(full_text)
                return data if isinstance(data, list) else [data]
            except Exception as e:
                stop_timer.set()
                timer_thread.join(timeout=1.0)
                print()
                err_msg = str(e)
                retryable = any(k in err_msg for k in ("503", "429", "UNAVAILABLE", "timed out", "Timeout"))
                if retryable and attempt < max_retries:
                    wait_sec = 10 * (2 ** (attempt - 1))
                    print(f"    ⏳ 일시적 오류({err_msg[:60]}...) - {wait_sec}초 후 재시도 ({attempt}/{max_retries - 1})...", flush=True)
                    time.sleep(wait_sec)
                else:
                    raise
    finally:
        for uf in uploaded_files:
            try:
                client.files.delete(name=uf.name)
            except Exception:
                pass


def main():
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        print("❌ GEMINI_API_KEY 환경 변수가 설정되어 있지 않습니다.")
        print("   CMD: set GEMINI_API_KEY=여기에_API_키_입력")
        print("   PowerShell: $env:GEMINI_API_KEY='여기에_API_키_입력'")
        sys.exit(1)

    if not PDF_DIR.exists():
        PDF_DIR.mkdir(parents=True, exist_ok=True)
        print(f"📁 '{PDF_DIR}' 폴더를 만들었습니다. 연도별 문제지·정답 PDF를 넣고 다시 실행하세요.")
        sys.exit(0)

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    groups = group_pdfs_by_year(PDF_DIR)
    if not groups:
        print(f"'{PDF_DIR}' 폴더에 연도(예: 2019)가 포함된 PDF 파일이 없습니다.")
        sys.exit(0)

    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(timeout=TIMEOUT_MS),
    )
    converted_cnt = 0

    for year, paths in groups.items():
        out_path = RAW_DIR / f"{year}_sets.json"
        if out_path.exists():
            print(f"⏭️  [{year}] 이미 변환됨 ({out_path.name}) → 건너뜀")
            continue

        print(f"\n🚀 [{year}학년도] 변환 시작 ({len(paths)}개 파일)")
        try:
            sets = convert_year(client, year, paths)
            out_path.write_text(
                json.dumps(sets, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
            q_cnt = sum(len(s.get("questions", [])) for s in sets)
            print(f"  💾 저장 완료: {out_path.name} ({len(sets)}세트, {q_cnt}문항)")
            converted_cnt += 1
        except Exception as e:
            print(f"  ❌ [{year}] 변환 실패: {e}")

        time.sleep(SLEEP_SEC)

    print(f"\n📦 일괄 변환 종료 (신규 변환: {converted_cnt}개 연도)")
    if Path("build.py").exists():
        print("🔧 build.py 자동 실행 중...")
        subprocess.run([sys.executable, "build.py"])


if __name__ == "__main__":
    main()
