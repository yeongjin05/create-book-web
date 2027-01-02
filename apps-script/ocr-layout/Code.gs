var OCR_SPACE_ENDPOINT = 'https://api.ocr.space/parse/image';
var NVIDIA_CHAT_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';
var NVIDIA_CLASSIFIER_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
var OCR_PAGE_TYPES = ['일반 본문', '대화 중심', '장 시작', '장 끝', '특수 조판', '목차'];
var OCR_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'bmp'];
var OCR_RESULT_PREFIX = 'ocr_result_';
var OCR_LAYOUT_PREFIX = 'ocr_layout_';
var OCR_CSV_PREFIX = 'ocr_boxes_';

/** Processes the curated issue #12 sample queue in small, resumable batches. */
function processOcrBatch() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    Logger.log('Another OCR batch is already running.');
    return;
  }

  try {
    var config = getConfig_(true);
    var root = DriveApp.getFolderById(config.samplesRootFolderId);
    var output = DriveApp.getFolderById(config.resultsFolderId);
    var pages = collectSamplePages_(root);
    var processed = 0;
    var startedAt = Date.now();

    for (var i = 0; i < pages.length; i++) {
      var page = pages[i];
      var resultName = OCR_RESULT_PREFIX + page.file.getId() + '.json';
      var existing = findFile_(output, resultName);
      if (existing && isCompletedResult_(existing)) continue;
      if (existing && !config.retryFailed) continue;

      var result;
      try {
        result = scanPage_(page, config);
      } catch (error) {
        result = makeErrorResult_(page, error);
      }
      saveResult_(output, resultName, JSON.stringify(result, null, 2));
      if (result.layout && result.layout.wordBoxes.length) {
        saveValidationFiles_(output, result);
      }
      processed++;

      if (processed >= config.batchSize || Date.now() - startedAt > 240000) break;
    }

    Logger.log(JSON.stringify({
      candidates: pages.length,
      processedThisRun: processed,
      elapsedMs: Date.now() - startedAt
    }));
  } finally {
    lock.releaseLock();
  }
}

/** Runs a one-page API and layout-rendering check using a Drive image ID. */
function testOcrSpaceApi() {
  var config = getConfig_(false);
  var testFileId = PropertiesService.getScriptProperties().getProperty('OCR_TEST_IMAGE_FILE_ID');
  if (!testFileId) throw new Error('Set OCR_TEST_IMAGE_FILE_ID in Script Properties first.');

  var file = DriveApp.getFileById(testFileId);
  var page = {
    file: file,
    category: 'API test',
    bookFolderName: '',
    isbn13: null,
    pageType: 'API test',
    printedPageNumber: null
  };
  var result = scanPage_(page, config);
  var output = DriveApp.getFolderById(config.resultsFolderId);
  saveResult_(output, OCR_RESULT_PREFIX + file.getId() + '.json', JSON.stringify(result, null, 2));
  if (result.layout && result.layout.wordBoxes.length) saveValidationFiles_(output, result);

  var summary = {
    status: result.status,
    httpStatus: result.ocr.httpStatus,
    ocrExitCode: result.ocr.ocrExitCode,
    imageWidthPx: result.image.widthPx,
    imageHeightPx: result.image.heightPx,
    lineCount: result.layout ? result.layout.lines.length : 0,
    wordBoxCount: result.layout ? result.layout.wordBoxes.length : 0,
    classificationStatus: result.classification ? result.classification.status : 'not_run',
    structuralCategory: result.classification && result.classification.result ? result.classification.result.structural_category : null,
    layoutTags: result.classification && result.classification.result ? result.classification.result.layout_tags : [],
    pageSide: result.classification && result.classification.result ? result.classification.result.page_side : null,
    needsReview: result.classification && result.classification.result ? result.classification.result.needs_review : true
  };
  Logger.log(JSON.stringify(summary));
  return summary;
}

/** Installs the 1-minute trigger used to resume the OCR queue without Codex. */
function installMinuteTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'processOcrBatch') return;
  }
  ScriptApp.newTrigger('processOcrBatch').timeBased().everyMinutes(1).create();
}

function getConfig_(requireSamplesRoot) {
  var properties = PropertiesService.getScriptProperties();
  var apiKey = properties.getProperty('OCR_SPACE_API_KEY');
  var nvidiaApiKey = properties.getProperty('NVIDIA_API_KEY');
  var rootId = properties.getProperty('SAMPLES_ROOT_FOLDER_ID');
  var resultsId = properties.getProperty('OCR_RESULTS_FOLDER_ID');
  if (!apiKey) throw new Error('Missing Script Property: OCR_SPACE_API_KEY');
  if (!nvidiaApiKey) throw new Error('Missing Script Property: NVIDIA_API_KEY');
  if (requireSamplesRoot && !rootId) throw new Error('Missing Script Property: SAMPLES_ROOT_FOLDER_ID');
  if (!resultsId) throw new Error('Missing Script Property: OCR_RESULTS_FOLDER_ID');

  var batchSize = parseInt(properties.getProperty('OCR_BATCH_SIZE') || '2', 10);
  if (!isFinite(batchSize) || batchSize < 1) batchSize = 2;
  return {
    ocrSpaceApiKey: apiKey,
    nvidiaApiKey: nvidiaApiKey,
    samplesRootFolderId: rootId,
    resultsFolderId: resultsId,
    batchSize: Math.min(batchSize, 5),
    retryFailed: properties.getProperty('OCR_RETRY_FAILED') === 'true'
  };
}

function collectSamplePages_(rootFolder) {
  var pages = [];
  var categories = rootFolder.getFolders();
  while (categories.hasNext()) {
    var categoryFolder = categories.next();
    var books = categoryFolder.getFolders();
    while (books.hasNext()) {
      var bookFolder = books.next();
      var pageTypes = bookFolder.getFolders();
      while (pageTypes.hasNext()) {
        var pageTypeFolder = pageTypes.next();
        if (OCR_PAGE_TYPES.indexOf(pageTypeFolder.getName()) === -1) continue;
        var files = pageTypeFolder.getFiles();
        while (files.hasNext()) {
          var file = files.next();
          if (!isSupportedImage_(file)) continue;
          var isbnMatch = bookFolder.getName().match(/(\d{13})/);
          pages.push({
            file: file,
            category: categoryFolder.getName(),
            bookFolderName: bookFolder.getName(),
            isbn13: isbnMatch ? isbnMatch[1] : null,
            pageType: pageTypeFolder.getName(),
            printedPageNumber: parsePrintedPageNumber_(file.getName())
          });
        }
      }
    }
  }

  pages.sort(function (a, b) {
    var aGroup = [a.category, a.bookFolderName, a.pageType].join('|');
    var bGroup = [b.category, b.bookFolderName, b.pageType].join('|');
    if (aGroup !== bGroup) return aGroup < bGroup ? -1 : 1;
    var aPage = a.printedPageNumber === null ? Infinity : a.printedPageNumber;
    var bPage = b.printedPageNumber === null ? Infinity : b.printedPageNumber;
    if (aPage !== bPage) return aPage - bPage;
    var aName = a.file.getName();
    var bName = b.file.getName();
    return aName < bName ? -1 : aName > bName ? 1 : 0;
  });
  return pages;
}

function isSupportedImage_(file) {
  var mimeType = String(file.getMimeType() || '').toLowerCase();
  if (mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/gif' || mimeType === 'image/bmp') return true;
  var match = file.getName().toLowerCase().match(/\.([^.]+)$/);
  return !!match && OCR_IMAGE_EXTENSIONS.indexOf(match[1]) !== -1;
}

function parsePrintedPageNumber_(fileName) {
  var match = String(fileName).match(/^\s*(\d{1,4})(?:\D|$)/);
  return match ? parseInt(match[1], 10) : null;
}

function scanPage_(page, config) {
  var file = page.file;
  var blob = file.getBlob().setName(file.getName());
  var dimensions = getImageDimensions_(blob);
  var response = UrlFetchApp.fetch(OCR_SPACE_ENDPOINT, {
    method: 'post',
    headers: { apikey: config.ocrSpaceApiKey },
    payload: {
      file: blob,
      language: 'kor',
      OCREngine: '2',
      isOverlayRequired: 'true',
      detectOrientation: 'false'
    },
    muteHttpExceptions: true
  });

  var httpStatus = response.getResponseCode();
  var responseText = response.getContentText();
  var rawResponse;
  try {
    rawResponse = JSON.parse(responseText);
  } catch (error) {
    throw new Error('OCR.space returned non-JSON response (HTTP ' + httpStatus + ').');
  }

  var exitCode = Number(rawResponse.OCRExitCode);
  var parsedPage = rawResponse.ParsedResults && rawResponse.ParsedResults.length ? rawResponse.ParsedResults[0] : null;
  var layout = parsedPage ? normalizeLayout_(parsedPage, dimensions.width, dimensions.height) : null;
  var classification = parsedPage ? classifyFromOcrJson_(rawResponse, dimensions, config.nvidiaApiKey) : {
    status: 'skipped_no_parsed_page',
    provider: 'NVIDIA',
    model: NVIDIA_CLASSIFIER_MODEL,
    inputType: 'OCR.space JSON only',
    result: null
  };
  return {
    schemaVersion: 1,
    status: exitCode === 1 ? 'success' : exitCode === 2 ? 'partial' : 'error',
    source: {
      driveFileId: file.getId(),
      fileName: file.getName(),
      category: page.category,
      bookFolderName: page.bookFolderName,
      isbn13: page.isbn13,
      pageType: page.pageType,
      printedPageNumber: page.printedPageNumber,
      driveUrl: file.getUrl()
    },
    image: {
      widthPx: dimensions.width,
      heightPx: dimensions.height,
      mimeType: blob.getContentType()
    },
    ocr: {
      provider: 'OCR.space',
      engine: 2,
      language: 'kor',
      httpStatus: httpStatus,
      ocrExitCode: rawResponse.OCRExitCode,
      processingTimeInMilliseconds: rawResponse.ProcessingTimeInMilliseconds || null,
      text: parsedPage ? parsedPage.ParsedText || '' : '',
      response: rawResponse
    },
    layout: layout,
    classification: classification,
    typography: {
      fontFamily: { value: null, returnedByProvider: false },
      pointSize: { value: null, returnedByProvider: false },
      ocrReportedLineHeightsPx: layout ? layout.lines.map(function (line) { return line.ocrReportedMaxHeightPx; }) : []
    },
    processedAt: new Date().toISOString()
  };
}

function classifyFromOcrJson_(ocrResponse, dimensions, apiKey) {
  var system = 'Classify book-page structure using only the OCR.space JSON in the user message. Do not use or request an image. Treat OCR text and coordinates as noisy evidence. Return one compact JSON object only.';
  var instructions = 'Classify one page. structural_category must be one of 제목, 목차, 인트로, 본문, 기타, 미확정. layout_tags may include 일반 본문, 대화 중심, 장 시작, 장 끝, 특수 조판, 목차. page_side must be 미확정 because no page sequence is provided. Include up to 3 short evidence items with OCR line number and bbox [left,top,width,height] in source-image pixels. Set needs_review true. Do not infer 인트로 from prose style. Return only these keys: structural_category, page_side, layout_tags, evidence, needs_review, missing_context.';
  var userContent = instructions + '\n\nOCR JSON:\n' + JSON.stringify({
    imageDimensionsPx: { width: dimensions.width, height: dimensions.height },
    ocrSpaceResponse: ocrResponse
  });
  var requestBody = {
    model: NVIDIA_CLASSIFIER_MODEL,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: userContent }
    ],
    max_tokens: 2048,
    temperature: 0,
    stream: false
  };

  try {
    var response = UrlFetchApp.fetch(NVIDIA_CHAT_ENDPOINT, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + apiKey },
      payload: JSON.stringify(requestBody),
      muteHttpExceptions: true
    });
    var httpStatus = response.getResponseCode();
    var responseText = response.getContentText();
    var raw;
    try {
      raw = JSON.parse(responseText);
    } catch (parseError) {
      return {
        status: 'invalid_provider_json',
        provider: 'NVIDIA',
        model: NVIDIA_CLASSIFIER_MODEL,
        inputType: 'OCR.space JSON only',
        httpStatus: httpStatus,
        error: 'NVIDIA returned a non-JSON response.'
      };
    }

    var choice = raw.choices && raw.choices.length ? raw.choices[0] : {};
    var message = choice.message || {};
    var content = message.content;
    var classification = content ? parseClassificationJson_(content) : null;
    return {
      status: httpStatus >= 200 && httpStatus < 300 && classification ? 'success' : 'no_final_json',
      provider: 'NVIDIA',
      model: NVIDIA_CLASSIFIER_MODEL,
      inputType: 'OCR.space JSON only',
      httpStatus: httpStatus,
      finishReason: choice.finish_reason || null,
      result: classification,
      responseText: content || null,
      error: httpStatus >= 400 ? 'NVIDIA HTTP ' + httpStatus : (content ? null : 'No final classification JSON was returned.')
    };
  } catch (error) {
    return {
      status: 'request_failed',
      provider: 'NVIDIA',
      model: NVIDIA_CLASSIFIER_MODEL,
      inputType: 'OCR.space JSON only',
      error: String(error && error.message ? error.message : error)
    };
  }
}

function parseClassificationJson_(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    var first = text.indexOf('{');
    var last = text.lastIndexOf('}');
    if (first < 0 || last <= first) return null;
    try {
      return JSON.parse(text.slice(first, last + 1));
    } catch (secondError) {
      return null;
    }
  }
}

function normalizeLayout_(parsedPage, imageWidth, imageHeight) {
  var overlay = parsedPage.TextOverlay || {};
  var rawLines = overlay.Lines || [];
  var lines = [];
  var wordBoxes = [];
  var numericTextBoxes = [];
  var nextId = 1;

  for (var lineIndex = 0; lineIndex < rawLines.length; lineIndex++) {
    var rawLine = rawLines[lineIndex];
    var words = rawLine.Words || [];
    var lineBoxes = [];
    var lineWordIds = [];
    for (var wordIndex = 0; wordIndex < words.length; wordIndex++) {
      var rawWord = words[wordIndex];
      var box = makeBox_(rawWord, imageWidth, imageHeight);
      box.id = nextId++;
      box.lineIndex = lineIndex + 1;
      box.wordIndex = wordIndex + 1;
      box.text = String(rawWord.WordText || '');
      box.rawOcrBox = rawWord;
      wordBoxes.push(box);
      lineBoxes.push(box);
      lineWordIds.push(box.id);
      if (/^[0-9０-９]{1,4}$/.test(box.text.trim())) numericTextBoxes.push(box);
    }

    lines.push({
      lineIndex: lineIndex + 1,
      wordBoxIds: lineWordIds,
      bounds: unionBoxes_(lineBoxes, imageWidth, imageHeight),
      ocrReportedMinTopPx: finiteNumber_(rawLine.MinTop),
      ocrReportedMaxHeightPx: finiteNumber_(rawLine.MaxHeight)
    });
  }

  return {
    coordinateSource: 'OCR.space TextOverlay word boxes',
    coordinateUnits: 'source image pixels',
    normalizedCoordinateRange: '0..1',
    lines: lines,
    wordBoxes: wordBoxes,
    numericTextBoxes: numericTextBoxes,
    allTextBounds: unionBoxes_(wordBoxes, imageWidth, imageHeight)
  };
}

function makeBox_(raw, imageWidth, imageHeight) {
  var left = finiteNumber_(raw.Left) || 0;
  var top = finiteNumber_(raw.Top) || 0;
  var width = finiteNumber_(raw.Width) || 0;
  var height = finiteNumber_(raw.Height) || 0;
  return {
    leftPx: left,
    topPx: top,
    widthPx: width,
    heightPx: height,
    leftNormalized: imageWidth ? left / imageWidth : null,
    topNormalized: imageHeight ? top / imageHeight : null,
    widthNormalized: imageWidth ? width / imageWidth : null,
    heightNormalized: imageHeight ? height / imageHeight : null
  };
}

function unionBoxes_(boxes, imageWidth, imageHeight) {
  if (!boxes.length) return null;
  var left = Infinity;
  var top = Infinity;
  var right = -Infinity;
  var bottom = -Infinity;
  for (var i = 0; i < boxes.length; i++) {
    left = Math.min(left, boxes[i].leftPx);
    top = Math.min(top, boxes[i].topPx);
    right = Math.max(right, boxes[i].leftPx + boxes[i].widthPx);
    bottom = Math.max(bottom, boxes[i].topPx + boxes[i].heightPx);
  }
  return makeBox_({ Left: left, Top: top, Width: right - left, Height: bottom - top }, imageWidth, imageHeight);
}

function makeErrorResult_(page, error) {
  return {
    schemaVersion: 1,
    status: 'error',
    source: {
      driveFileId: page.file.getId(),
      fileName: page.file.getName(),
      category: page.category,
      bookFolderName: page.bookFolderName,
      isbn13: page.isbn13,
      pageType: page.pageType,
      printedPageNumber: page.printedPageNumber
    },
    error: String(error && error.message ? error.message : error),
    processedAt: new Date().toISOString()
  };
}

function saveValidationFiles_(folder, result) {
  var id = result.source.driveFileId;
  upsertTextFile_(folder, OCR_LAYOUT_PREFIX + id + '.html', buildLayoutHtml_(result), 'text/html');
  upsertTextFile_(folder, OCR_CSV_PREFIX + id + '.csv', buildBoxesCsv_(result), 'text/csv');
}

function buildLayoutHtml_(result) {
  var width = result.image.widthPx;
  var height = result.image.heightPx;
  var layout = result.layout;
  var parts = [];
  parts.push('<!doctype html><html lang="ko"><meta charset="utf-8"><title>OCR layout validation</title>');
  parts.push('<style>body{font:14px system-ui,sans-serif;margin:24px;color:#172033}.page{width:min(100%,1000px);margin:12px auto;border:1px solid #475569;background:#fff}svg{display:block;width:100%;height:auto}.line{fill:none;stroke:#94a3b8;stroke-width:1;stroke-dasharray:5 3}.box{fill:rgba(37,99,235,.06);stroke:#2563eb;stroke-width:1;cursor:pointer}.box.numeric{stroke:#dc2626;stroke-width:2}.ocrtext{font-family:sans-serif;fill:#111827;pointer-events:none}.coord{font:7px sans-serif;fill:#b91c1c;pointer-events:none}.coords-off .coord{display:none}#detail{position:sticky;top:0;background:#f8fafc;border:1px solid #cbd5e1;padding:10px;margin:10px 0}table{border-collapse:collapse;width:100%;font-size:12px}td,th{border:1px solid #cbd5e1;padding:4px;text-align:left}th{position:sticky;top:45px;background:#e2e8f0}</style>');
  parts.push('<h1>OCR layout validation</h1><p>Canvas: ' + width + ' × ' + height + ' px. Box coordinates come directly from OCR.space TextOverlay.</p>');
  if (result.classification && result.classification.result) {
    var decision = result.classification.result;
    parts.push('<section><h2>NVIDIA classification from OCR JSON</h2><p><b>Structural category:</b> ' + escapeHtml_(decision.structural_category || '미확정') + ' · <b>Page side:</b> ' + escapeHtml_(decision.page_side || '미확정') + ' · <b>Needs review:</b> ' + escapeHtml_(String(decision.needs_review)) + '</p><p><b>Layout tags:</b> ' + escapeHtml_((decision.layout_tags || []).join(', ')) + '</p><ul>');
    var evidence = decision.evidence || [];
    for (var e = 0; e < evidence.length; e++) {
      var item = evidence[e];
      parts.push('<li>Line ' + escapeHtml_(String(item.line || '')) + ' · bbox ' + escapeHtml_(JSON.stringify(item.bbox || item.bbox_px || [])) + (item.text ? ' · ' + escapeHtml_(item.text) : '') + '</li>');
    }
    parts.push('</ul></section>');
  }
  parts.push('<button id="toggleCoords">Hide coordinate labels</button><div id="detail">Select a word box to inspect its OCR text and exact box values.</div>');
  parts.push('<div class="page"><svg viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="OCR word boxes and text">');
  parts.push('<rect x="0" y="0" width="' + width + '" height="' + height + '" fill="#fff" stroke="#111827" stroke-width="2"/>');

  for (var i = 0; i < layout.lines.length; i++) {
    var line = layout.lines[i];
    if (!line.bounds) continue;
    var lb = line.bounds;
    parts.push('<rect class="line" x="' + lb.leftPx + '" y="' + lb.topPx + '" width="' + lb.widthPx + '" height="' + lb.heightPx + '"><title>Line ' + line.lineIndex + ': x=' + lb.leftPx + ', y=' + lb.topPx + ', w=' + lb.widthPx + ', h=' + lb.heightPx + '</title></rect>');
  }

  for (var j = 0; j < layout.wordBoxes.length; j++) {
    var box = layout.wordBoxes[j];
    var numericClass = /^[0-9０-９]{1,4}$/.test(box.text.trim()) ? ' numeric' : '';
    var title = 'Box ' + box.id + ' | ' + box.text + ' | x=' + box.leftPx + ', y=' + box.topPx + ', w=' + box.widthPx + ', h=' + box.heightPx;
    parts.push('<g><rect class="box' + numericClass + '" data-id="' + box.id + '" x="' + box.leftPx + '" y="' + box.topPx + '" width="' + box.widthPx + '" height="' + box.heightPx + '"><title>' + escapeXml_(title) + '</title></rect>');
    parts.push('<text class="ocrtext" x="' + (box.leftPx + 1) + '" y="' + (box.topPx + Math.max(1, box.heightPx - 1)) + '" font-size="8">' + escapeXml_(box.text) + '</text>');
    parts.push('<text class="coord" x="' + box.leftPx + '" y="' + Math.max(8, box.topPx - 2) + '">' + box.leftPx + ',' + box.topPx + ' ' + box.widthPx + '×' + box.heightPx + '</text></g>');
  }
  parts.push('</svg></div><h2>OCR boxes and exact returned coordinates</h2>');
  parts.push('<table><thead><tr><th>ID</th><th>Line</th><th>Text</th><th>x px</th><th>y px</th><th>width px</th><th>height px</th><th>x 0–1</th><th>y 0–1</th><th>w 0–1</th><th>h 0–1</th></tr></thead><tbody>');
  for (var k = 0; k < layout.wordBoxes.length; k++) {
    var row = layout.wordBoxes[k];
    parts.push('<tr><td>' + row.id + '</td><td>' + row.lineIndex + '</td><td>' + escapeHtml_(row.text) + '</td><td>' + row.leftPx + '</td><td>' + row.topPx + '</td><td>' + row.widthPx + '</td><td>' + row.heightPx + '</td><td>' + row.leftNormalized.toFixed(6) + '</td><td>' + row.topNormalized.toFixed(6) + '</td><td>' + row.widthNormalized.toFixed(6) + '</td><td>' + row.heightNormalized.toFixed(6) + '</td></tr>');
  }
  parts.push('</tbody></table><script>document.getElementById("toggleCoords").onclick=function(){document.body.classList.toggle("coords-off");this.textContent=document.body.classList.contains("coords-off")?"Show coordinate labels":"Hide coordinate labels";};document.querySelectorAll(".box").forEach(function(box){box.addEventListener("click",function(){var title=box.querySelector("title");document.getElementById("detail").textContent=title?title.textContent:"OCR box "+box.dataset.id;});});</script></html>');
  return parts.join('\n');
}

function buildBoxesCsv_(result) {
  var rows = [['box_id', 'line_index', 'word_index', 'text', 'left_px', 'top_px', 'width_px', 'height_px', 'left_normalized', 'top_normalized', 'width_normalized', 'height_normalized']];
  var boxes = result.layout.wordBoxes;
  for (var i = 0; i < boxes.length; i++) {
    var b = boxes[i];
    rows.push([b.id, b.lineIndex, b.wordIndex, b.text, b.leftPx, b.topPx, b.widthPx, b.heightPx, b.leftNormalized, b.topNormalized, b.widthNormalized, b.heightNormalized]);
  }
  return rows.map(function (row) { return row.map(csvCell_).join(','); }).join('\n') + '\n';
}

function getImageDimensions_(blob) {
  var bytes = blob.getBytes();
  function u8(index) { return bytes[index] & 255; }
  function u16be(index) { return (u8(index) << 8) | u8(index + 1); }
  function u32be(index) { return (u8(index) * 16777216) + (u8(index + 1) << 16) + (u8(index + 2) << 8) + u8(index + 3); }

  if (bytes.length >= 24 && u8(0) === 137 && u8(1) === 80 && u8(2) === 78 && u8(3) === 71) {
    return { width: u32be(16), height: u32be(20) };
  }
  if (bytes.length >= 10 && u8(0) === 71 && u8(1) === 73 && u8(2) === 70) {
    return { width: u8(6) | (u8(7) << 8), height: u8(8) | (u8(9) << 8) };
  }
  if (bytes.length >= 26 && u8(0) === 66 && u8(1) === 77) {
    return { width: u8(18) | (u8(19) << 8) | (u8(20) << 16) | (u8(21) << 24), height: Math.abs(u8(22) | (u8(23) << 8) | (u8(24) << 16) | (u8(25) << 24)) };
  }
  if (bytes.length >= 4 && u8(0) === 255 && u8(1) === 216) {
    var index = 2;
    var sof = [192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207];
    while (index + 8 < bytes.length) {
      while (index < bytes.length && u8(index) !== 255) index++;
      while (index < bytes.length && u8(index) === 255) index++;
      var marker = u8(index++);
      if (marker === 217 || marker === 218) break;
      if (marker === 1 || (marker >= 208 && marker <= 215)) continue;
      var segmentLength = u16be(index);
      if (sof.indexOf(marker) !== -1) return { height: u16be(index + 3), width: u16be(index + 5) };
      index += segmentLength;
    }
  }
  throw new Error('Cannot read image dimensions. Use JPEG, PNG, GIF, or BMP page images.');
}

function isCompletedResult_(file) {
  try {
    var result = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
    return result.status === 'success' || result.status === 'partial';
  } catch (error) {
    return false;
  }
}

function findFile_(folder, name) {
  var files = folder.getFilesByName(name);
  return files.hasNext() ? files.next() : null;
}

function saveResult_(folder, name, content) {
  upsertTextFile_(folder, name, content, 'application/json');
}

function upsertTextFile_(folder, name, content, mimeType) {
  var file = findFile_(folder, name);
  if (file) {
    file.setContent(content);
    return file;
  }
  return folder.createFile(name, content, mimeType);
}

function finiteNumber_(value) {
  var number = Number(value);
  return isFinite(number) ? number : null;
}

function csvCell_(value) {
  var text = value === null || value === undefined ? '' : String(value);
  return '"' + text.replace(/"/g, '""') + '"';
}

function escapeXml_(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function escapeHtml_(value) {
  return escapeXml_(value);
}
