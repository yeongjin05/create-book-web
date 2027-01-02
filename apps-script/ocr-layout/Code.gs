var OCR_SPACE_ENDPOINT = 'https://api.ocr.space/parse/image';
var NVIDIA_CHAT_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';
var NVIDIA_CLASSIFIER_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
var OCR_PAGE_TYPES = ['제목', '목차', '인트로', '좌측 본문', '우측 본문'];
var OCR_REVIEW_FOLDER = '_분류 보류';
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
      if (existing && !config.retryFailed && !needsClassificationMigration_(existing)) continue;

      var result;
      try {
        result = scanPage_(page, config);
      } catch (error) {
        result = makeErrorResult_(page, error);
      }
      saveResult_(output, resultName, JSON.stringify(result, null, 2));
      if (result.image && result.classification) {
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
    bookFolderName: '',
    isbn13: null,
    pageType: 'API test',
    fileSequenceNumber: null
  };
  var result = scanPage_(page, config);
  var output = DriveApp.getFolderById(config.resultsFolderId);
  saveResult_(output, OCR_RESULT_PREFIX + file.getId() + '.json', JSON.stringify(result, null, 2));
  if (result.image && result.classification) saveValidationFiles_(output, result);

  var summary = {
    status: result.status,
    httpStatus: result.ocr.httpStatus,
    ocrExitCode: result.ocr.ocrExitCode,
    imageWidthPx: result.image.widthPx,
    imageHeightPx: result.image.heightPx,
    lineCount: result.layout ? result.layout.lines.length : 0,
    wordBoxCount: result.layout ? result.layout.wordBoxes.length : 0,
    classificationStatus: result.classification ? result.classification.status : 'not_run',
    pageType: result.classification && result.classification.result ? result.classification.result.page_type : null,
    printedPageNumber: result.classification && result.classification.result ? result.classification.result.printed_page_number : null,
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
  var books = rootFolder.getFolders();
  while (books.hasNext()) {
    var bookFolder = books.next();
    var pageTypeFolders = bookFolder.getFolders();
    while (pageTypeFolders.hasNext()) {
      var pageTypeFolder = pageTypeFolders.next();
      var pageType = getPageTypeFromFolderName_(pageTypeFolder.getName());
      if (!pageType) continue;
      var folderOrderMatch = pageTypeFolder.getName().match(/^(\d+)_/);
      var files = pageTypeFolder.getFiles();
      while (files.hasNext()) {
        var file = files.next();
        if (!isSupportedImage_(file)) continue;
        var isbnMatch = bookFolder.getName().match(/(\d{13})/);
        pages.push({
          file: file,
          bookFolderName: bookFolder.getName(),
          isbn13: isbnMatch ? isbnMatch[1] : null,
          pageType: pageType,
          pageFolderName: pageTypeFolder.getName(),
          pageFolderOrder: folderOrderMatch ? Number(folderOrderMatch[1]) : null,
          fileSequenceNumber: parseFileSequenceNumber_(file.getName())
        });
      }
    }
  }

  pages.sort(function (a, b) {
    var aGroup = [a.bookFolderName, a.pageFolderName].join('|');
    var bGroup = [b.bookFolderName, b.pageFolderName].join('|');
    if (aGroup !== bGroup) return aGroup < bGroup ? -1 : 1;
    var aPage = a.fileSequenceNumber === null ? Infinity : a.fileSequenceNumber;
    var bPage = b.fileSequenceNumber === null ? Infinity : b.fileSequenceNumber;
    if (aPage !== bPage) return aPage - bPage;
    var aName = a.file.getName();
    var bName = b.file.getName();
    return aName < bName ? -1 : aName > bName ? 1 : 0;
  });
  return pages;
}

function getPageTypeFromFolderName_(folderName) {
  var match = String(folderName).match(/^\d+_(.+)$/);
  var pageType = match ? match[1] : String(folderName);
  return OCR_PAGE_TYPES.indexOf(pageType) === -1 ? null : pageType;
}

function isSupportedImage_(file) {
  var mimeType = String(file.getMimeType() || '').toLowerCase();
  if (mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/gif' || mimeType === 'image/bmp') return true;
  var match = file.getName().toLowerCase().match(/\.([^.]+)$/);
  return !!match && OCR_IMAGE_EXTENSIONS.indexOf(match[1]) !== -1;
}

function parseFileSequenceNumber_(fileName) {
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
  var classification = parsedPage ? classifyFromOcrJson_(rawResponse, dimensions, page, config.nvidiaApiKey) : {
    status: 'skipped_no_parsed_page',
    provider: 'NVIDIA',
    model: NVIDIA_CLASSIFIER_MODEL,
    inputType: 'OCR.space JSON and page context',
    result: null
  };
  return {
    schemaVersion: 1,
    status: exitCode === 1 ? 'success' : exitCode === 2 ? 'partial' : 'error',
    source: {
      driveFileId: file.getId(),
      fileName: file.getName(),
      bookFolderName: page.bookFolderName,
      isbn13: page.isbn13,
      pageType: page.pageType,
      pageFolderName: page.pageFolderName || null,
      pageFolderOrder: page.pageFolderOrder === undefined ? null : page.pageFolderOrder,
      fileSequenceNumber: page.fileSequenceNumber === undefined ? null : page.fileSequenceNumber,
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

function classifyFromOcrJson_(ocrResponse, dimensions, page, apiKey) {
  var system = 'Classify one book page from the complete OCR.space JSON and supplied page context. Treat OCR text and boxes as noisy evidence. Use only the documented page types. Do not invent subtypes or assign a folder number. Return one compact JSON object only.';
  var instructions = 'Classify this page from the complete OCR JSON and context. Use exactly one page_type: 제목, 목차, 인트로, 좌측 본문, 우측 본문, or _분류 보류. Do not use any other label. Do not assign a numeric folder prefix; each book’s folder order is determined separately from its actual composition. Do not treat fileSequenceNumber as the printed page number. Distinguish the printed page number from exercise numbers. For 좌측 본문 or 우측 본문, use a clearly identified printed page number or explicit page-side metadata; if the side is unclear, choose _분류 보류. Return a compact JSON object with exactly these keys: page_type, printed_page_number, evidence, sequence_evidence, needs_review, missing_context. evidence is an array with at most 3 short strings quoted or paraphrased from OCR. missing_context is an array of strings. The OCR JSON below is complete; use it in full.';
  var userContent = instructions + '\n\nPage context and full OCR JSON:\n' + JSON.stringify({
    bookId: page.bookFolderName || null,
    isbn13: page.isbn13 || null,
    fileSequenceNumber: page.fileSequenceNumber === undefined ? null : page.fileSequenceNumber,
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
    reasoning_effort: 'none',
    response_format: { type: 'json_object' },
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
        inputType: 'OCR.space JSON and page context',
        httpStatus: httpStatus,
        error: 'NVIDIA returned a non-JSON response.'
      };
    }

    var choice = raw.choices && raw.choices.length ? raw.choices[0] : {};
    var message = choice.message || {};
    var content = message.content;
    var classification = content ? parseClassificationJson_(content) : null;
    var invalidClassification = classification && !isValidPageClassification_(classification);
    if (invalidClassification) classification = null;
    var providerError = raw.error && raw.error.message ? String(raw.error.message) : null;
    var status = httpStatus < 200 || httpStatus >= 300 ? 'http_error' : (classification ? 'success' : (invalidClassification ? 'invalid_classification_json' : 'no_final_json'));
    return {
      status: status,
      provider: 'NVIDIA',
      model: NVIDIA_CLASSIFIER_MODEL,
      inputType: 'OCR.space JSON and page context',
      httpStatus: httpStatus,
      finishReason: choice.finish_reason || null,
      result: classification,
      responseText: content || null,
      error: httpStatus >= 400 ? 'NVIDIA HTTP ' + httpStatus + (providerError ? ': ' + providerError : '') : (invalidClassification ? 'NVIDIA returned a classification that does not match the documented JSON schema.' : (content ? null : 'No final classification JSON was returned.'))
    };
  } catch (error) {
    return {
      status: 'request_failed',
      provider: 'NVIDIA',
      model: NVIDIA_CLASSIFIER_MODEL,
      inputType: 'OCR.space JSON and page context',
      error: String(error && error.message ? error.message : error)
    };
  }
}

function isValidPageClassification_(classification) {
  var allowedTypes = OCR_PAGE_TYPES.concat([OCR_REVIEW_FOLDER]);
  if (!classification || allowedTypes.indexOf(classification.page_type) === -1) return false;
  if (typeof classification.needs_review !== 'boolean') return false;
  if (classification.page_type === OCR_REVIEW_FOLDER && !classification.needs_review) return false;
  if (classification.printed_page_number !== null && classification.printed_page_number !== undefined && !isFinite(Number(classification.printed_page_number))) return false;
  if (!Array.isArray(classification.evidence) || classification.evidence.length > 3) return false;
  for (var i = 0; i < classification.evidence.length; i++) {
    if (typeof classification.evidence[i] !== 'string') return false;
  }
  if (typeof classification.sequence_evidence !== 'string') return false;
  if (!Array.isArray(classification.missing_context)) return false;
  for (var j = 0; j < classification.missing_context.length; j++) {
    if (typeof classification.missing_context[j] !== 'string') return false;
  }
  return true;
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
      bookFolderName: page.bookFolderName,
      isbn13: page.isbn13,
      pageType: page.pageType,
      pageFolderName: page.pageFolderName || null,
      pageFolderOrder: page.pageFolderOrder === undefined ? null : page.pageFolderOrder,
      fileSequenceNumber: page.fileSequenceNumber === undefined ? null : page.fileSequenceNumber
    },
    error: String(error && error.message ? error.message : error),
    processedAt: new Date().toISOString()
  };
}

function saveValidationFiles_(folder, result) {
  var id = result.source.driveFileId;
  var oldHtml = findFile_(folder, OCR_LAYOUT_PREFIX + id + '.html');
  if (oldHtml) oldHtml.setTrashed(true);
  var sourceImage = DriveApp.getFileById(id).getBlob();
  upsertTextFile_(folder, OCR_LAYOUT_PREFIX + id + '.svg', buildLayoutSvg_(result, sourceImage), 'image/svg+xml');
  upsertTextFile_(folder, OCR_CSV_PREFIX + id + '.csv', buildBoxesCsv_(result), 'text/csv');
}

function buildLayoutSvg_(result, sourceImage) {
  var width = result.image.widthPx;
  var height = result.image.heightPx;
  var layout = result.layout || { lines: [], wordBoxes: [] };
  var parts = [];
  var imageMimeType = sourceImage.getContentType() || result.image.mimeType || 'image/jpeg';
  var imageDataUrl = 'data:' + imageMimeType + ';base64,' + Utilities.base64Encode(sourceImage.getBytes());
  parts.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '">');
  parts.push('<title>Source page with OCR word boxes</title>');
  parts.push('<image x="0" y="0" width="' + width + '" height="' + height + '" href="' + imageDataUrl + '"/>');
  if (result.classification && result.classification.result) {
    var decision = result.classification.result;
    parts.push('<metadata>Page type: ' + escapeXml_(decision.page_type || OCR_REVIEW_FOLDER) + '; printed page number: ' + escapeXml_(decision.printed_page_number === null || decision.printed_page_number === undefined ? '' : String(decision.printed_page_number)) + '; needs review: ' + escapeXml_(String(decision.needs_review)) + '</metadata>');
  }

  for (var i = 0; i < layout.lines.length; i++) {
    var line = layout.lines[i];
    if (!line.bounds) continue;
    var lb = line.bounds;
    parts.push('<rect x="' + lb.leftPx + '" y="' + lb.topPx + '" width="' + lb.widthPx + '" height="' + lb.heightPx + '" fill="none" stroke="#94a3b8" stroke-width="1" stroke-dasharray="5 3"><title>Line ' + line.lineIndex + ': x=' + lb.leftPx + ', y=' + lb.topPx + ', w=' + lb.widthPx + ', h=' + lb.heightPx + '</title></rect>');
  }

  for (var j = 0; j < layout.wordBoxes.length; j++) {
    var box = layout.wordBoxes[j];
    var numericStroke = /^[0-9０-９]{1,4}$/.test(box.text.trim()) ? '#dc2626' : '#2563eb';
    var title = 'Box ' + box.id + ' | ' + box.text + ' | x=' + box.leftPx + ', y=' + box.topPx + ', w=' + box.widthPx + ', h=' + box.heightPx;
    parts.push('<g><rect x="' + box.leftPx + '" y="' + box.topPx + '" width="' + box.widthPx + '" height="' + box.heightPx + '" fill="none" stroke="' + numericStroke + '" stroke-width="1"><title>' + escapeXml_(title) + '</title></rect>');
    parts.push('<text x="' + (box.leftPx + 1) + '" y="' + (box.topPx + Math.max(1, box.heightPx - 1)) + '" font-family="sans-serif" font-size="8" fill="#111827" pointer-events="none">' + escapeXml_(box.text) + '</text></g>');
  }
  parts.push('</svg>');
  return parts.join('\n');
}

function buildBoxesCsv_(result) {
  var rows = [['box_id', 'line_index', 'word_index', 'text', 'left_px', 'top_px', 'width_px', 'height_px', 'left_normalized', 'top_normalized', 'width_normalized', 'height_normalized']];
  var boxes = result.layout ? result.layout.wordBoxes : [];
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
    var ocrComplete = result.status === 'success' || result.status === 'partial';
    var classificationComplete = result.classification &&
      result.classification.status === 'success' &&
      result.classification.inputType === 'OCR.space JSON and page context' &&
      isValidPageClassification_(result.classification.result);
    return ocrComplete && classificationComplete;
  } catch (error) {
    return false;
  }
}

function needsClassificationMigration_(file) {
  try {
    var result = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
    var previousInput = result.classification && result.classification.inputType;
    return previousInput === 'OCR.space JSON only' || previousInput === 'Source page image and page context';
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
