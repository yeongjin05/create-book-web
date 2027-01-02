# Apps Script book-page classification and OCR

This Apps Script sends the source page image to OCR.space, then passes the complete OCR.space response JSON and page context to NVIDIA for classification. The JSON includes recognized text and source-pixel word boxes; it is passed in full rather than summarized or truncated.

## Classification standard

Use only these page types:

- `제목`
- `목차`
- `인트로`
- `좌측 본문`
- `우측 본문`

Do not add `본문`, `일반 본문`, `대화 중심`, `장 시작`, `장 끝`, or `특수 조판` as page types. A page folder's numeric prefix is based on that book's actual composition order. It is not permanently mapped to a page type. If the page type or physical side cannot be established, send it to `_분류 보류/` for review. See [the project classification and OCR workflow](../../docs/photo-classification-and-ocr-workflow.md) for the full rule.

The sample root follows the existing per-book Drive structure:

```text
레이아웃 표본 사진/
  ISBN_책 제목/
    00_제목/
    01_목차/
    02_인트로/
    03_좌측 본문/
    04_우측 본문/
```

The numeric prefixes above are examples only. The actual prefix and set of folders vary by book. The script reads the suffix after the prefix and stores the original folder name and order. `_분류 대기/` and `_분류 보류/` are review queues, not page-type folders for the OCR batch.

## Configure and run

In Apps Script **Project Settings → Script properties**, add:

| Property | Value |
| --- | --- |
| `OCR_SPACE_API_KEY` | OCR.space API key |
| `NVIDIA_API_KEY` | NVIDIA API key for OCR JSON classification |
| `SAMPLES_ROOT_FOLDER_ID` | Drive ID for `레이아웃 표본 사진` |
| `OCR_RESULTS_FOLDER_ID` | Drive ID for a separate results folder |
| `OCR_TEST_IMAGE_FILE_ID` | Optional image ID for `testOcrSpaceApi()` |
| `OCR_BATCH_SIZE` | Optional; defaults to `2`, maximum `5` |
| `OCR_RETRY_FAILED` | Optional; set to `true` to retry failed results |

1. Create a standalone Apps Script project and add `Code.gs` and `appsscript.json`.
2. Add the Script Properties above.
3. Run `testOcrSpaceApi()` on one image, or run `processOcrBatch()` for the curated per-book folders.
4. Run `installMinuteTrigger()` once to resume the queue every minute.

## Results

For each page, the JSON keeps the source file and folder metadata, the complete OCR.space response, the JSON-based page classification, normalized line and word boxes, and processing status. A filename sequence number is recorded separately; it is never treated as the printed page number. NVIDIA reasoning is disabled for this fixed-schema classification request so its output-token budget is available for the final JSON result.

The visual result is `ocr_layout_<drive-file-id>.svg`. It embeds the original page image and draws OCR line and word boxes on top of that image. Numeric OCR boxes are outlined in red as page-number candidates. The exact pixel and normalized coordinates are in `ocr_boxes_<drive-file-id>.csv`. No HTML layout file is generated.

The one-page fixture in `examples/` is an API/layout preflight only. It is not a rights-verified sample and does not count toward any book or page totals.

## API references

- [OCR.space API](https://ocr.space/ocrapi)
- [NVIDIA Nemotron 3.5 Super VL](https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b?section=deploy)
- [Apps Script Properties Service](https://developers.google.com/apps-script/guides/properties)
- [Apps Script UrlFetchApp](https://developers.google.com/apps-script/reference/url-fetch/url-fetch-app)
- [Apps Script installable triggers](https://developers.google.com/apps-script/guides/triggers/installable)
