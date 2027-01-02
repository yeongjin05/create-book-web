# OCR.space 사전 점검 결과

사용자가 제공한 Drive ZIP의 `9788954772877/preview/page_008.jpg` 한 장으로 API 연결과 레이아웃 좌표를 확인했습니다. OCR.space 응답은 HTTP 200, `OCRExitCode=1`이며 텍스트 줄 36개와 단어 상자 335개를 반환했습니다.

## 실제 페이지 사진과 OCR 영역

아래 PNG는 원본 페이지 사진 위에 OCR.space가 반환한 줄 영역과 단어 영역을 그린 결과입니다. 빨간 테두리는 숫자로 인식된 단어 상자입니다.

![원본 사진 위에 OCR 줄·단어 영역을 표시한 PNG](ocr-space-test-layout.png)

`ocr-space-test-layout.png`는 PNG 사진 파일입니다. `ocr-space-test-response.json`에는 OCR.space 원본 JSON 응답, `ocr-space-test-boxes.csv`에는 단어별 픽셀 좌표와 0–1 정규화 좌표가 있습니다. `ocr-space-test-layout.svg`는 같은 오버레이의 벡터 이미지입니다.

분류 요청에는 요약하지 않은 전체 OCR JSON과 페이지 문맥을 보냈습니다. NVIDIA API가 HTTP 200으로 응답했고, 입력은 11,458 토큰, 출력은 121 토큰이었습니다. 출력 한도 `max_tokens: 2048`은 응답에 적용했습니다. 결과는 문서의 분류 기준에 따른 `좌측 본문`, 인쇄 쪽번호 12입니다.

이 한 장은 API·레이아웃 사전 점검용입니다. 판본과 사용 권한을 확인한 표본이 아니며, 표본 수 집계에 포함하지 않습니다.
