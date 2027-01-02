# 책 페이지 사진 분류와 OCR 자동화

## 목적

책 페이지 사진은 책별 폴더 안의 분류 폴더에 보관합니다. OCR.space가 반환한 전체 JSON을 NVIDIA 분류 모델의 입력으로 사용하며, 원본 OCR 응답과 분류 결과를 각각 보관합니다. 이 작업은 Codex가 실행 중이지 않아도 자동으로 돌아가야 합니다.

## Drive 폴더 구조

원본 사진은 Git에 넣지 않고 Google Drive에 둡니다. 책 폴더는 ISBN을 고유 ID로 사용하고, ISBN이 없는 책은 내부에서 만든 고유 ID를 사용합니다. 분류 이름은 정해진 용어를 공통으로 쓰지만, 번호는 분류 종류에 고정하지 않습니다. 번호는 책마다 실제로 확인한 구성 순서에 따라 새로 매깁니다.

```text
레이아웃 표본 사진/
├── _분류 대기/
│   └── ISBN_책 제목/
│       └── 스캔 사진
├── _분류 보류/
│   └── ISBN_책 제목/
│       └── 검수할 사진
├── ISBN_책 A/
│   ├── 00_제목/
│   │   └── 001.jpg
│   ├── 01_목차/
│   │   └── 008.jpg
│   ├── 02_인트로/
│   │   └── 012.jpg
│   ├── 03_좌측 본문/
│       └── 020.jpg
│   └── 04_우측 본문/
│       └── 021.jpg
├── ISBN_책 B/
│   ├── 00_제목/
│   │   └── 001.jpg
│   ├── 01_인트로/
│   │   └── 004.jpg
│   ├── 02_목차/
│   │   └── 009.jpg
│   └── 03_좌측 본문/
│       └── 015.jpg
└── ISBN_책 C/
    ├── 00_제목/
    │   └── 001.jpg
    ├── 01_목차/
    │   └── 006.jpg
    └── 02_좌측 본문/
        └── 014.jpg
```

스캔 앱은 `_분류 대기/<책 ID>/`에 사진을 저장합니다. 분류와 순서 분석이 끝나면 사진을 그 책의 구성 폴더로 옮깁니다. 트리의 숫자는 각 책에서 실제로 확인한 구성 순서입니다. 예시처럼 책 A의 `01`은 목차지만 책 B의 `01`은 인트로일 수 있습니다. 인트로가 없는 책 C에는 인트로 폴더가 없습니다. 폴더는 사진이 실제로 배정되는 구성에 대해서만 만들며, 각 폴더 안에 해당 사진 파일을 넣습니다. 사진 이름에는 분류명을 넣지 않습니다. 낮은 확신도 사진은 `_분류 보류/<책 ID>/` 검수 큐에만 두고, 최종 책 폴더에는 확정한 다섯 범주만 남깁니다.

펼친 면을 한 번에 찍었다면 좌우 쪽을 먼저 각각 한 쪽짜리 이미지로 만들어야 합니다. 좌우 본문 폴더는 촬영된 페이지의 실제 위치를 뜻합니다. 낱장 사진만으로 좌우 위치를 알 수 없다면 페이지 번호나 촬영 단계에서 받은 위치 정보로 확인하고, 확인되지 않으면 분류 보류로 보냅니다.

## Codex 없이 실행할 위치

Google Drive를 사진 저장소로 쓰는 동안에는 Google Apps Script가 가장 단순한 자동 실행 장소입니다. [script.google.com](https://script.google.com)에서 독립형 프로젝트를 만들고, Apps Script의 `DriveApp`으로 대기 폴더를 읽고 분류된 폴더로 사진을 옮깁니다. `UrlFetchApp`으로 분류 API와 OCR API를 호출합니다.

Apps Script에는 Drive 파일 업로드 전용 이벤트 트리거가 없으므로, 설치형 시간 트리거가 대기 폴더를 주기적으로 확인하도록 합니다. 시간 트리거는 빠르면 1분 간격으로 실행할 수 있고 사용자의 컴퓨터나 Codex가 켜져 있을 필요가 없습니다. 스크립트는 만든 계정의 권한으로 실행됩니다. 호출이 겹치지 않도록 실행 잠금과 이미 처리한 파일 확인을 둡니다.

화면에서 노드를 연결해 설정하려면 n8n도 Google Drive Trigger와 HTTP Request로 같은 흐름을 만들 수 있습니다. Drive Trigger도 기본적으로 주기 확인 방식이며, 자동화 서버가 계속 실행되어야 합니다. Drive에 있는 책 폴더를 늘려갈 때 루트 아래 대기 폴더를 재귀적으로 찾는 Apps Script가 별도 감시 노드를 관리하는 것보다 단순합니다.

설정할 값은 다음과 같습니다.

- `BOOKS_ROOT_FOLDER_ID`: 책별 폴더가 모인 Drive 폴더 ID
- `NVIDIA_API_KEY`: NVIDIA API 키
- 시간 트리거: 대기 폴더 확인 함수, 1분 간격

API 키는 저장소 코드에 적지 않고 Apps Script 프로젝트 설정의 Script Properties에 보관합니다. Apps Script의 `DriveApp`, `UrlFetchApp`, Script Properties 문서를 참고합니다.

## 1단계: OCR 및 레이아웃 결과 기록

원본 사진을 OCR.space Engine 2에 보냅니다. 응답에는 인식한 텍스트와 `TextOverlay.Lines[].Words[]`의 단어별 bounding box가 들어 있습니다. 원본 응답 전체를 JSON으로 보관하고, 좌표와 텍스트를 요약하거나 잘라내지 않습니다. 글꼴 이름과 실제 글자 크기는 OCR 응답에 없으므로 별도 측정 또는 검수값으로 기록합니다.

OCR API 응답은 분류 폴더 이름을 바꾸지 않습니다. 응답 JSON에는 최소한 다음 원본 연결 정보를 함께 남깁니다.

- 책 ID, 분류 폴더명, Drive 사진 ID, 원본 파일명
- 이미지 폭·높이, 크롭/회전/원근 보정 여부와 변환 정보
- 인쇄 쪽수 후보와 OCR confidence (인쇄 쪽수가 없는 경우 null)
- OCR provider/model, 처리 시각, API 원본 응답
- 텍스트 영역별 텍스트, bounding box 좌표, confidence
- 검수 상태와 사람이 수정한 값

본문 영역의 바깥 경계, 쪽번호·머리말 위치와 여백은 OCR 상자에서 계산할 수 있지만, 사람이 검수할 수 있게 원본 텍스트 상자도 보존합니다. 책의 실제 폭·높이와 촬영 변환 정보가 있어야 좌표를 mm로 환산할 수 있습니다. OCR이 글꼴 이름, 실제 글자 크기, 장평·자간을 정확히 돌려주는 것은 아니므로 이 값은 별도 측정 또는 검수값으로 기록합니다.

## 2단계: 전체 OCR JSON으로 페이지 분류와 구성 순서 찾기

전체 OCR.space 응답 JSON과 책 ID, 파일 시퀀스 번호, 이미지 크기를 NVIDIA의 `nvidia/nemotron-3.5-super-vl-120b-a12b`에 텍스트 입력으로 보냅니다. 파일 시퀀스 번호는 사진 파일을 정렬하기 위한 값이며 인쇄 쪽수로 취급하지 않습니다. 분류 모델은 OCR JSON의 텍스트와 상자를 근거로 페이지 종류를 제안합니다. OCR JSON에서 종류나 물리적 좌우 위치를 확인할 수 없으면 `_분류 보류/<책 ID>/`로 보냅니다.

분류 모델이 반환할 수 있는 페이지 종류는 다음 다섯 개뿐입니다.

```text
제목
목차
인트로
좌측 본문
우측 본문
```

`본문`, `일반 본문`, `대화 중심`, `장 시작`, `장 끝`, `특수 조판`은 별도 페이지 유형으로 추가하지 않습니다. 분류 응답의 근거는 OCR JSON에서 확인한 짧은 텍스트로 씁니다. 좌표와 줄 경계는 원본 `TextOverlay.Lines[].Words[]` JSON에서 별도로 보존하므로, 분류 모델이 좌표를 다시 만들지 않습니다.

각 페이지의 종류와 인쇄 쪽수, 목차 항목, 장·절 제목, 파일 시퀀스 같은 순서 근거를 모아 책의 실제 구성을 정합니다. 페이지 종류를 폴더 번호에 고정 매핑하지 않습니다. 실제 등장 순서에 따라 각 책 폴더에 `00_`, `01_`, `02_` 순번을 붙입니다. 불분명한 종류나 좌우 위치는 모델의 확신 표현만으로 확정하지 않습니다.

NVIDIA 모델 페이지에는 개발용 free endpoint가 표시되어 있지만, NVIDIA trial 안내는 입력과 출력을 서비스 개선 목적으로 기록할 수 있다고 설명합니다. 계정별 요청 한도는 가입 후 endpoint 화면에서 확인해야 합니다. 실제 페이지 OCR JSON을 보내기 전에 이 조건을 확인합니다.

## NVIDIA API에서 확인한 사항

### 페이지 분류 모델

- Model: `nvidia/nemotron-3.5-super-vl-120b-a12b`
- Endpoint: `https://integrate.api.nvidia.com/v1/chat/completions`
- 요청에는 전체 OCR JSON을 텍스트 입력으로 보냅니다.
- `reasoning_effort: "none"`을 사용해 추론 토큰이 출력 예산을 소진하지 않게 합니다. JSON 분류 결과의 출력 상한은 `max_tokens: 2048`입니다.
- 출력은 텍스트이며, 분류 폴더로 이동하는 동작은 우리 스크립트가 수행합니다.

### OCR 모델

- Model: `nvidia/nemotron-ocr-v2`
- Endpoint: `https://ai.api.nvidia.com/v1/cv/nvidia/nemotron-ocr-v2`
- `merge_levels`로 word, sentence, paragraph 단위 결과를 요청할 수 있습니다.
- API 예제는 작은 입력을 base64로 보내며, base64 문자열이 180,000자 미만인지 확인합니다. 큰 스캔 사진은 NVIDIA NVCF Assets API를 사용하거나, 글자를 읽을 수 있는 품질을 유지하면서 전처리해야 합니다.

## 확인한 대체 OCR API

Google Cloud Vision의 `DOCUMENT_TEXT_DETECTION`도 문서의 page/block/paragraph/word 구조와 bounding box를 반환합니다. 현재 가격표에는 월 첫 1,000 unit 무료 구간이 표시되어 있습니다. 이 API 역시 텍스트와 위치를 추출하는 도구라서 제목·목차·인트로·좌우 본문 폴더 분류는 별도의 분류 단계가 필요합니다.

## 구현 순서

1. Drive 루트와 책별 고유 ID, 분류 대기 위치를 정합니다.
2. Apps Script 프로젝트를 만들고 Drive 루트 ID와 API key를 Script Properties에 설정합니다.
3. 대기 사진에서 페이지 종류와 쪽수·순서 근거를 추출합니다.
4. 책별로 실제 구성의 상대 순서를 계산하고, 존재하는 구성 폴더만 순번을 붙여 생성합니다.
5. 사진을 해당 구성 폴더로 옮깁니다. 분류·순서 보류와 API 오류는 서로 구분하고 재처리할 수 있게 합니다.
6. 분류가 끝난 사진에 OCR API를 호출하고 원본 응답과 정규화한 레이아웃 정보를 사진에 연결해 저장합니다.
7. 스캔 이미지에 bounding box를 덧그려 OCR 좌표와 페이지 영역을 사람이 확인할 수 있게 합니다.

이 문서는 처리할 책 수나 표본 사진 수를 미리 제한하지 않습니다.

## 참고 자료

- [NVIDIA Nemotron 3.5 Super VL model/API](https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b?section=deploy)
- [NVIDIA Nemotron 3.5 Super VL model card](https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b/modelcard)
- [NVIDIA Nemotron OCR v2 API reference](https://build.nvidia.com/nvidia/nemotron-ocr-v2/apireference)
- [NVIDIA NVCF Create Asset API](https://docs.api.nvidia.com/cloud-functions/reference/createasset)
- [Google Cloud Vision OCR](https://docs.cloud.google.com/vision/docs/ocr)
- [Google Cloud Vision pricing](https://cloud.google.com/vision/pricing)
- [Apps Script installable triggers](https://developers.google.com/apps-script/guides/triggers/installable)
- [Apps Script Drive File API](https://developers.google.com/apps-script/reference/drive/file)
- [Apps Script UrlFetchApp](https://developers.google.com/apps-script/reference/url-fetch/url-fetch-app)
- [Apps Script Properties Service](https://developers.google.com/apps-script/guides/properties)
- [n8n Google Drive Trigger](https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.googledrivetrigger/)
