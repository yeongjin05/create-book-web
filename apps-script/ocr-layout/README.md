# Apps Script OCR and layout capture

This Apps Script handles the curated OCR sample and the requested OCR-to-classification flow. It uploads each full page image to OCR.space Engine 2, retains the raw response, then sends that OCR JSON (text and boxes, no image) to NVIDIA Nemotron 3.5 Super VL for structural classification. It writes the OCR word boxes, line bounds, numeric text boxes, normalized image coordinates, and NVIDIA classification result to Drive.

The validation HTML draws the OCR-returned boxes on a blank canvas with the source image's pixel aspect ratio. It prints the OCR text and box coordinates; the CSV contains every box's `x`, `y`, `width`, and `height` in source pixels and normalized 0–1 values. The renderer takes box positions and sizes from `TextOverlay.Lines[].Words[]` without estimating them from the page.

OCR.space returns word text and bounding boxes, but it does not return a font family or point size. The JSON keeps the provider's direct per-word and per-line heights and records font family and point size as unavailable.

## Sample scope

Place only the selected issue #12 pages under this folder structure:

```text
samples/
  소설/
    책제목_9780000000000/
      일반 본문/
      대화 중심/
      장 시작/
      장 끝/
      특수 조판/
      목차/
```

The issue's initial target is at least three edition-verified books, about 30 pages per book, and at least five odd and five even printed page numbers per book. The initial mix is general body (10), dialogue-heavy (5), chapter opening (3), chapter ending (3), and special layout (3), with table of contents recorded separately. Page types can overlap. Name selected image files with the printed page number first, such as `012_body.jpg`.

The 6.9 GB ZIP is not an Apps Script input. Extract it outside Apps Script, confirm image rights and edition metadata, then place the selected full-page image files in the sample tree. The single ZIP page used for the API connection check is only a connection/layout-format test; it is not an approved layout sample and is not included in the aggregate sample scope.

## Store the API key

In the Apps Script editor, open **Project Settings → Script properties** and add:

| Property | Value |
| --- | --- |
| `OCR_SPACE_API_KEY` | The OCR.space key |
| `NVIDIA_API_KEY` | The NVIDIA API key used to classify the OCR JSON |
| `SAMPLES_ROOT_FOLDER_ID` | The Drive ID of the curated `samples` folder |
| `OCR_RESULTS_FOLDER_ID` | The Drive ID of a separate results folder |
| `OCR_TEST_IMAGE_FILE_ID` | Optional: one full-page image ID for `testOcrSpaceApi()` |
| `OCR_BATCH_SIZE` | Optional; defaults to `2`, maximum `5` |
| `OCR_RETRY_FAILED` | Optional; set to `true` to retry saved failures |

The script reads the key with:

```javascript
PropertiesService.getScriptProperties().getProperty('OCR_SPACE_API_KEY')
```

Do not paste the key into `Code.gs`, project manifests, logs, or Git.

## Run

1. Create a standalone Apps Script project and add `Code.gs` and `appsscript.json`.
2. Add the Script Properties above.
3. Run `testOcrSpaceApi()` on one full-page image. It sends the full image to OCR.space, then sends the returned OCR JSON to NVIDIA as text. It writes the OCR JSON result, NVIDIA classification, layout HTML, and box CSV to the results folder.
4. Run `installMinuteTrigger()` once to create the recurring queue trigger.
5. The trigger calls `processOcrBatch()`. A script lock prevents overlapping runs; successful result files act as checkpoints.

The HTML canvas uses the source image's pixel dimensions and draws each OCR word box from the values returned by OCR.space. Numeric text boxes are outlined in red as page-number candidates; the script does not decide which candidate is the printed page number. The HTML includes the NVIDIA classification from OCR JSON, a coordinate toggle, a click-to-inspect detail panel, and a full table.

The output folder contains `ocr_result_<drive-file-id>.json`, `ocr_layout_<drive-file-id>.html`, and `ocr_boxes_<drive-file-id>.csv` files. The JSON includes the complete OCR.space response and the normalized line and word box data.

## References

- [OCR.space API](https://ocr.space/ocrapi)
- [Apps Script Properties Service](https://developers.google.com/apps-script/guides/properties)
- [Apps Script UrlFetchApp](https://developers.google.com/apps-script/reference/url-fetch/url-fetch-app)
- [Apps Script installable triggers](https://developers.google.com/apps-script/guides/triggers/installable)
