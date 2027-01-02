# OCR.space preflight fixture

This is a one-page API and layout-format check using `9788954772877/preview/page_008.jpg` from the Drive ZIP the user supplied. The request succeeded with HTTP 200 and `OCRExitCode=1`; OCR.space returned 36 lines and 335 word boxes.

`ocr-space-test-response.json` contains the provider response, `ocr-space-test-layout.html` draws the returned boxes and OCR text on a 1109 × 1400 px canvas, and `ocr-space-test-boxes.csv` lists each returned box with pixel and normalized coordinates. The original JPEG is kept in the separate review branch so the implementation branch remains free of source images. This one-page connection check is not a rights-verified book sample and is not counted toward issue #12's sample totals.
