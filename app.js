const formats = [
  { name: '신국판', width: 152, height: 225, category: 'STANDARD', uses: '소설 · 자기계발 · 인문 · 경제경영' },
  { name: '국판', width: 148, height: 210, category: 'CLASSIC', uses: '소설 · 에세이 · 일반 단행본' },
  { name: '4·6판', width: 128, height: 188, category: 'POCKET', uses: '시집 · 에세이 · 휴대용 도서' },
  { name: '4·6배판', width: 188, height: 257, category: 'LARGE', uses: '교재 · 문제집 · 전문서적' },
  { name: '국배판 (A4)', width: 210, height: 297, category: 'A4 FORMAT', uses: '잡지 · 화보집 · 학습교재' },
];

// Provisional layout combines the publisher-template side margins with one
// graduate-thesis guide's title, body, and folio settings. That guide's
// 182 × 257 mm page differs from this editor's 188 × 257 mm 4·6-bae format.
// These are sample values, not per-format statistical averages.
const observedLayout = {
  titleTopMm: 35,
  horizontalMarginMm: 25,
  bodyBottomMm: 20,
  folioBottomMm: 25,
  bodyFontPt: 11,
  titleFontPt: 16,
  lineHeight: 2,
  source: '북퍼브 Word 템플릿과 숭실대 학위논문 서식 표본',
};

const draftKey = 'book-format-editor-draft-v1';
const grid = document.querySelector('#format-grid');
const paper = document.querySelector('#paper-sheet');
const titleInput = document.querySelector('#manuscript-title');
const bodyInput = document.querySelector('#manuscript-body');
const charCount = document.querySelector('#character-count');
const saveState = document.querySelector('#save-state');
const layoutHint = document.querySelector('#layout-hint');
let saveTimer;
let selected = 0;

let draft = {};
try {
  draft = JSON.parse(localStorage.getItem(draftKey) || '{}');
} catch {
  draft = {};
}
if (Number.isInteger(draft.selected) && formats[draft.selected]) selected = draft.selected;
titleInput.value = typeof draft.title === 'string' ? draft.title : '';
if (typeof draft.body === 'string') bodyInput.innerText = draft.body;

formats.forEach((format, index) => {
  const button = document.createElement('button');
  button.className = 'format-card';
  button.type = 'button';
  button.setAttribute('aria-pressed', String(index === selected));
  button.setAttribute('aria-label', `${format.name}, ${format.width} 곱하기 ${format.height} 밀리미터 선택`);
  button.innerHTML = `<span class="card-top"><span class="card-index">0${index + 1}</span><span class="card-category">${format.category}</span></span><span class="mini-stage"><span class="mini-page" style="--ratio:${format.width}/${format.height}"><span>${format.name}</span></span></span><span class="card-bottom"><strong>${format.name}</strong><small>판형 ${format.width} × ${format.height} mm</small><span class="card-arrow" aria-hidden="true">↗</span></span><span class="card-uses">${format.uses}</span>`;
  button.addEventListener('click', () => {
    selectFormat(index);
    focusAtEnd(bodyInput);
  });
  grid.append(button);
});

function selectFormat(index) {
  selected = index;
  const format = formats[index];
  document.querySelectorAll('.format-card').forEach((card, cardIndex) => {
    card.setAttribute('aria-pressed', String(cardIndex === index));
  });
  document.querySelector('#selected-name').textContent = format.name;
  document.querySelector('#selected-size').textContent = `${format.width} × ${format.height} mm`;
  paper.style.setProperty('--paper-ratio', `${format.width} / ${format.height}`);
  applyObservedLayout(format);
  saveDraft();
}

function applyObservedLayout(format = formats[selected]) {
  const scale = paper.getBoundingClientRect().width / format.width;
  if (!Number.isFinite(scale) || scale <= 0) return;
  const contentWidthMm = format.width - observedLayout.horizontalMarginMm * 2;
  const contentHeightMm = format.height - observedLayout.titleTopMm - observedLayout.folioBottomMm;

  paper.style.setProperty('--page-padding-top', `${observedLayout.titleTopMm * scale}px`);
  paper.style.setProperty('--page-padding-right', `${observedLayout.horizontalMarginMm * scale}px`);
  paper.style.setProperty('--page-padding-bottom', `${observedLayout.bodyBottomMm * scale}px`);
  paper.style.setProperty('--page-padding-left', `${observedLayout.horizontalMarginMm * scale}px`);
  paper.style.setProperty('--page-folio-extra-bottom', `${(observedLayout.folioBottomMm - observedLayout.bodyBottomMm) * scale}px`);
  paper.style.setProperty('--layout-rule-top-space', `${20 * scale}px`);
  paper.style.setProperty('--layout-rule-bottom-space', `${23 * scale}px`);
  paper.style.setProperty('--layout-footer-top-space', `${20 * scale}px`);
  const pointToPagePixel = (points) => `${points * 25.4 / 72 * scale}px`;
  bodyInput.style.setProperty('--layout-body-size', pointToPagePixel(observedLayout.bodyFontPt));
  bodyInput.style.setProperty('--layout-body-font', '"한컴바탕", "바탕", serif');
  bodyInput.style.setProperty('--layout-line-height', String(observedLayout.lineHeight));
  titleInput.style.setProperty('--layout-title-size', pointToPagePixel(observedLayout.titleFontPt));
  layoutHint.textContent = `${format.name} · 판면 기준 영역 ${contentWidthMm} × ${contentHeightMm} mm · 제목 시작 상단 35 mm · 좌우 여백 25 mm · 본문 11 pt / 행간 200% · 쪽번호 하단 중앙 25 mm. ${observedLayout.source}의 표본값이며 판형별 평균은 아닙니다.`;
}

function focusAtEnd(element) {
  element.focus({ preventScroll: true });
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

function updateCharacterCount() {
  const bodyText = bodyInput.innerText.replace(/\n$/, '');
  charCount.textContent = String(titleInput.value.length + bodyText.length);
}

function saveDraft() {
  const bodyText = bodyInput.innerText.replace(/\n$/, '');
  try {
    localStorage.setItem(draftKey, JSON.stringify({
      selected,
      title: titleInput.value,
      body: bodyText,
    }));
    saveState.innerHTML = '<i></i> 이 브라우저에 저장됐어요';
  } catch {
    saveState.innerHTML = '<i class="save-error"></i> 브라우저 저장을 사용할 수 없어요';
  }
  updateCharacterCount();
}

function handleWriting() {
  saveState.textContent = '저장 중…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDraft, 180);
}

titleInput.addEventListener('input', handleWriting);
bodyInput.addEventListener('input', handleWriting);
window.addEventListener('resize', () => applyObservedLayout(), { passive: true });
selectFormat(selected);
updateCharacterCount();
