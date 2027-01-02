# Apps Script 책 페이지 OCR 및 분류

## 목적

이 Apps Script는 Google Drive에 있는 책 페이지 사진을 읽어 OCR.space에 전송하고, OCR.space가 반환한 전체 JSON을 NVIDIA 모델에 보내 페이지 종류와 인쇄 쪽번호를 분류합니다. 처리 결과는 별도 Drive 폴더에 JSON, SVG 이미지, CSV로 저장합니다.

NVIDIA에는 책 사진을 보내지 않습니다. OCR.space가 만든 전체 응답 JSON과 책 폴더·ISBN·파일 시퀀스·사진 크기만 텍스트로 전달합니다. 입력 JSON을 잘라내거나 요약하지 않습니다. 요청의 `max_tokens: 2048`은 **응답 출력 상한**입니다.

현재 스크립트는 이미 책별 폴더로 정리된 사진을 처리합니다. 사진을 책 폴더로 옮기거나, 페이지 종류 폴더를 만들거나, 분류 결과에 따라 파일을 이동하지 않습니다. 폴더 구성과 분류 기준은 사람이 먼저 확인하고, 이 스크립트는 OCR·분류 결과를 기록하는 단계에서 사용합니다.

## 처리 흐름

1. **Drive 폴더에서 사진 찾기**: `processOcrBatch()`가 `SAMPLES_ROOT_FOLDER_ID`의 바로 아래에 있는 책 폴더를 읽습니다. 각 책 폴더 안에서 분류 기준에 맞는 페이지 폴더만 읽습니다. JPG, JPEG, PNG, GIF, BMP 파일을 지원합니다.
2. **중복·재처리 여부 확인**: 각 사진의 Drive 파일 ID로 결과 파일 이름을 찾습니다. OCR과 분류가 모두 성공한 결과는 건너뜁니다. 기존 실패 결과는 기본 설정에서 건너뛰며, `OCR_RETRY_FAILED=true`이면 다시 처리합니다. 동시에 실행되는 배치는 Apps Script 잠금으로 막습니다.
3. **OCR.space 호출**: 사진 원본을 OCR.space Engine 2에 한국어로 전송하고 `TextOverlay`를 요청합니다. 응답 전체를 보존합니다. OCR.space가 반환한 단어별 텍스트와 좌표를 바탕으로 줄 경계, 단어 경계, 숫자 후보를 정리합니다.
4. **NVIDIA 분류 호출**: OCR.space 전체 JSON에 책 폴더명, ISBN, 파일 시퀀스 번호, 이미지 크기를 더해 NVIDIA에 JSON 텍스트로 보냅니다. NVIDIA는 문서의 다섯 페이지 유형 중 하나, 인쇄 쪽번호, 짧은 근거, 검수 여부를 JSON으로 반환합니다.
5. **응답 검사 및 결과 저장**: 분류 JSON의 필수 키와 값이 기준에 맞는지 확인합니다. 사진의 기존 결과 JSON을 갱신하고, 원본 사진 위에 OCR 상자를 그린 SVG와 좌표 CSV를 생성합니다.
6. **배치 이어서 실행**: `processOcrBatch()`는 한 번에 설정된 장수만 처리하고 종료합니다. 1분 트리거가 있으면 다음 실행에서 미처리 사진을 이어서 찾습니다. 파일을 옮기거나 이미 성공한 항목을 다시 호출하지 않습니다.

한 사진에서 OCR.space가 페이지를 해석하지 못하면 NVIDIA 요청은 건너뜁니다. 외부 API 오류나 잘못된 JSON은 결과 파일에 상태와 오류를 기록합니다. 그 결과는 `OCR_RETRY_FAILED`를 켜거나 단일 사진 테스트를 다시 실행해 재처리할 수 있습니다.

## Drive 폴더와 분류 기준

`SAMPLES_ROOT_FOLDER_ID`는 다음처럼 **책 폴더가 바로 아래에 놓인 루트**를 가리켜야 합니다.

```text
레이아웃 표본 사진/
  ISBN_책 제목/
    00_제목/
    01_목차/
    02_인트로/
    03_좌측 본문/
    04_우측 본문/
```

숫자 접두사는 예시입니다. 접두사와 폴더의 실제 순서는 책마다 그 책의 구성 순서대로 정합니다. 예를 들어 한 책에서 목차가 인트로보다 먼저 나오면 `01_목차`, 다른 책에서 인트로가 먼저 나오면 `01_인트로`가 될 수 있습니다. 숫자를 페이지 유형에 고정 매핑하지 않습니다. 스크립트는 폴더 이름의 숫자와 뒤의 페이지 유형을 따로 기록합니다.

허용되는 페이지 유형은 다음 다섯 가지입니다.

- `제목`
- `목차`
- `인트로`
- `좌측 본문`
- `우측 본문`

`본문`, `일반 본문`, `대화 중심`, `장 시작`, `장 끝`, `특수 조판`은 페이지 유형으로 사용하지 않습니다. 종류나 물리적인 좌우 쪽을 판단할 근거가 부족하면 분류를 확정하지 말고 `_분류 보류`로 둡니다. 루트에 두는 `_분류 대기`와 `_분류 보류` 큐는 이 배치가 재귀적으로 검색하지 않습니다. 처리 대상 사진은 각 책 폴더 아래의 이름이 맞는 페이지 유형 폴더에 있어야 합니다.

파일명의 첫 부분에서 숫자 1–4자리를 읽어 `fileSequenceNumber`로 저장하고 정렬에 사용합니다. 이 값은 파일 정렬용 번호이며 인쇄 쪽번호가 아닙니다. NVIDIA 결과의 `printed_page_number`에 인쇄된 페이지 번호를 따로 저장합니다.

## 준비물과 권한

- 독립형 Google Apps Script 프로젝트
- OCR.space API 키
- NVIDIA API 키 및 `nvidia/nemotron-3.5-super-vl-120b-a12b` 호출 권한
- 사진을 읽을 수 있는 Drive 권한과 결과를 쓸 수 있는 Drive 폴더
- Apps Script에서 Drive, 외부 HTTP 요청, 시간 기반 트리거 권한

`appsscript.json`은 V8 런타임을 쓰고 Drive, `UrlFetchApp`, 시간 트리거 권한을 선언합니다. 처음 실행할 때 Apps Script 권한 승인 화면에서 이 권한을 승인해야 합니다.

## Script Properties 설정

Apps Script 편집기의 **프로젝트 설정 → 스크립트 속성**에 아래 값을 추가합니다. API 키를 `Code.gs`, README, Drive 결과 파일 또는 Git에 적지 않습니다.

| 속성 | 필수 여부 | 설명 |
| --- | --- | --- |
| `OCR_SPACE_API_KEY` | 필수 | OCR.space 요청 인증 키 |
| `NVIDIA_API_KEY` | 필수 | NVIDIA 분류 요청의 Bearer 키 |
| `SAMPLES_ROOT_FOLDER_ID` | 배치 처리에 필수 | 책별 페이지 폴더가 들어 있는 Drive 루트 ID |
| `OCR_RESULTS_FOLDER_ID` | 필수 | JSON, SVG, CSV 결과를 저장할 Drive 폴더 ID |
| `OCR_TEST_IMAGE_FILE_ID` | 단일 사진 테스트에 필수 | `testOcrSpaceApi()`가 읽을 Drive 사진 파일 ID |
| `OCR_BATCH_SIZE` | 선택 | 실행당 사진 수. 기본값 2, 허용 범위 1–5 |
| `OCR_RETRY_FAILED` | 선택 | `true`이면 미완료·실패 결과를 다시 처리. 기본값은 `false` |

Drive URL의 `/folders/` 뒤에 오는 문자열이 폴더 ID이고, `/file/d/` 뒤에 오는 문자열이 파일 ID입니다. `OCR_TEST_IMAGE_FILE_ID`는 배치 처리에는 사용되지 않습니다. `testOcrSpaceApi()`를 실행할 때만 필요합니다.

## 설치 및 실행

1. Apps Script에서 독립형 프로젝트를 만들고 이 폴더의 `Code.gs`와 `appsscript.json` 내용을 추가합니다.
2. Drive에 결과 폴더를 만들고 표의 Script Properties를 입력합니다. 배치를 돌릴 경우 `레이아웃 표본 사진` 루트와 책별 페이지 유형 폴더도 준비합니다.
3. 먼저 사진 파일 ID를 `OCR_TEST_IMAGE_FILE_ID`에 넣고 `testOcrSpaceApi()`를 실행합니다. 첫 실행은 권한을 승인합니다.
4. Apps Script 실행 로그의 요약에서 OCR HTTP 상태, `OCRExitCode`, 인식 줄 수와 단어 상자 수, NVIDIA 분류 상태, 페이지 유형, 인쇄 쪽번호, 검수 여부를 확인합니다.
5. 결과 폴더에서 `ocr_result_<Drive 파일 ID>.json`, `ocr_layout_<Drive 파일 ID>.svg`, `ocr_boxes_<Drive 파일 ID>.csv`를 확인합니다.
6. 테스트 결과가 맞으면 `processOcrBatch()`를 직접 한 번 실행해 배치 동작을 확인합니다.
7. 자동으로 이어서 처리하려면 `installMinuteTrigger()`를 한 번 실행합니다. 기존 `processOcrBatch` 트리거가 있으면 중복으로 만들지 않습니다. 더 이상 자동 실행하지 않을 때는 Apps Script의 트리거 화면에서 해당 시간 트리거를 삭제합니다.

단일 사진 테스트와 배치 처리는 같은 `OCR_RESULTS_FOLDER_ID`를 사용합니다. 같은 사진을 반복 실행하면 Drive 파일 ID에 해당하는 결과 파일을 새로 쌓지 않고 갱신합니다.

## 실행 함수

| 함수 | 용도 | 동작 |
| --- | --- | --- |
| `testOcrSpaceApi()` | 한 장으로 API·결과 형식 확인 | `OCR_TEST_IMAGE_FILE_ID`를 읽어 OCR, NVIDIA 분류, 결과 저장을 순서대로 실행하고 요약을 로그로 반환 |
| `processOcrBatch()` | 준비된 책 폴더 배치 처리 | 폴더에서 사진을 모아 미처리 항목을 최대 `OCR_BATCH_SIZE`장 처리. 호출 4분이 지나면 더 처리하지 않고 종료 |
| `installMinuteTrigger()` | 자동 배치 재개 | `processOcrBatch()`를 매분 호출하는 시간 트리거를 중복 없이 설치 |

## API 요청과 분류 응답

### OCR.space

- 엔드포인트: `https://api.ocr.space/parse/image`
- 엔진: `2`
- 언어: `kor`
- `isOverlayRequired: true`로 `TextOverlay.Lines[].Words[]`의 단어별 bounding box를 받습니다.
- HTTP 상태와 `OCRExitCode`를 각각 기록합니다. `OCRExitCode=1`은 성공, `2`는 부분 결과, 그 외는 오류로 기록합니다.
- OCR 응답 원문 전체를 `ocr.response`에 보존합니다.

### NVIDIA

- 엔드포인트: `https://integrate.api.nvidia.com/v1/chat/completions`
- 모델: `nvidia/nemotron-3.5-super-vl-120b-a12b`
- 이미지가 아니라 전체 OCR.space 응답 JSON과 페이지 문맥을 JSON 텍스트로 보냅니다.
- `max_tokens: 2048`은 출력 제한입니다. 입력 OCR JSON의 길이를 2,048 토큰으로 자르지 않습니다.
- 고정 형식 결과를 받기 위해 `reasoning_effort: "none"`, `response_format: {"type":"json_object"}`, `temperature: 0`을 사용합니다.
- 분류 응답에는 `page_type`, `printed_page_number`, `evidence`, `sequence_evidence`, `needs_review`, `missing_context`가 들어갑니다.
- `page_type`은 위의 다섯 종류 또는 `_분류 보류`여야 합니다. 그 외 값이나 형식이 맞지 않는 응답은 성공으로 표시하지 않습니다.

모델은 페이지 유형을 제안하지만 폴더 번호를 만들거나 Drive 파일을 옮기지 않습니다. `좌측 본문`과 `우측 본문`은 인쇄 쪽번호 또는 촬영 위치 같은 명확한 근거가 있을 때만 선택해야 합니다. 그 근거가 없으면 `_분류 보류`가 맞습니다.

## 생성되는 결과 파일

사진마다 Drive 파일 ID를 기준으로 다음 파일을 저장합니다.

### `ocr_result_<Drive 파일 ID>.json`

사진 출처와 책 폴더 정보, 파일 시퀀스, 이미지 크기, OCR.space HTTP 상태와 전체 응답, NVIDIA 모델·상태·분류 결과, 줄·단어 좌표, 처리 시각을 보관합니다. 좌표는 원본 이미지 픽셀 단위와 0–1 정규화 값을 함께 저장합니다. 분류 JSON은 OCR이 반환한 원래 좌표를 대신하거나 수정하지 않습니다.

OCR.space는 글꼴 이름과 실제 포인트 크기를 제공하지 않습니다. 따라서 JSON에서 `fontFamily`와 `pointSize`는 미확인으로 두며, OCR이 반환한 줄 높이만 별도 기록합니다.

### `ocr_layout_<Drive 파일 ID>.svg`

원본 페이지 사진을 삽입하고 OCR.space 좌표로 줄과 단어 상자를 겹쳐 그린 SVG 이미지입니다. 줄 경계는 회색 점선, 일반 단어 상자는 파란색, 1–4자리 숫자 후보는 빨간색입니다. 숫자 후보는 인쇄 쪽번호로 확정된 값이 아닙니다. 이미지 메타데이터에 분류 유형, 인쇄 쪽번호, 검수 여부를 넣습니다. 예전 실행에서 같은 ID의 HTML 결과가 있으면 휴지통으로 옮기고 새 HTML은 만들지 않습니다.

### `ocr_boxes_<Drive 파일 ID>.csv`

단어 상자마다 `box_id`, 줄·단어 순서, OCR 텍스트, `left/top/width/height` 픽셀 좌표, 각 값의 정규화 좌표를 한 행으로 저장합니다. CSV의 좌표는 OCR.space 반환값에서 가져오며 화면을 보고 다시 추정하지 않습니다.

## 재실행과 오류 확인

- 한 번의 `processOcrBatch()`는 기본 2장, 최대 5장을 처리합니다. 4분을 넘기면 현재까지 저장하고 종료합니다.
- 스크립트 잠금으로 배치가 겹치지 않게 합니다. 시간 트리거는 다음 실행에서 남은 파일을 다시 찾습니다.
- OCR과 분류가 모두 유효한 성공 결과는 건너뜁니다. 기존 실패 파일은 기본값에서 재시도하지 않습니다. 실패 결과를 다시 보내려면 `OCR_RETRY_FAILED`를 문자열 `true`로 설정합니다.
- OCR API가 잘못된 JSON을 반환하거나 앱스크립트가 예외를 만나면 오류를 JSON 결과에 저장합니다. NVIDIA HTTP 오류·잘못된 분류 결과도 분류 상태와 오류 메시지로 기록합니다.
- `Logger.log`에는 배치 건수·소요 시간과 단일 사진 테스트 요약이 남습니다. API 키는 로그에 출력하지 않습니다.
- 입력 사진은 Drive에서 읽기만 합니다. 코드가 사진을 이동·삭제·덮어쓰지 않습니다.

## 예제 결과

[`examples/`](examples/)에는 한 페이지의 OCR.space 원본 JSON, NVIDIA 분류 결과 JSON, 좌표 CSV, 원본 사진 위에 OCR 영역을 그린 PNG와 SVG가 있습니다. 이 파일은 API 연결과 좌표 형식을 점검한 한 장짜리 사전 테스트입니다. 판본과 사용 권한을 확인한 레이아웃 표본으로 간주하지 않으며 집계 수에도 넣지 않습니다.

## 참고 자료

- [프로젝트 사진 분류와 OCR 기준](../../docs/photo-classification-and-ocr-workflow.md)
- [OCR.space API](https://ocr.space/ocrapi)
- [NVIDIA Nemotron 3.5 Super VL](https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b?section=deploy)
- [Apps Script Script Properties](https://developers.google.com/apps-script/guides/properties)
- [Apps Script Drive](https://developers.google.com/apps-script/reference/drive)
- [Apps Script UrlFetchApp](https://developers.google.com/apps-script/reference/url-fetch/url-fetch-app)
- [Apps Script installable triggers](https://developers.google.com/apps-script/guides/triggers/installable)
