const formats = [
  { name: '신국판', short: '신국판', width: 152, height: 225, category: 'STANDARD EDITION', uses: ['소설', '자기계발서', '인문학', '경제·경영서'], description: '읽기 편한 크기와 안정적인 지면으로 가장 폭넓게 쓰이는 단행본 판형입니다.' },
  { name: '국판', short: '국판', width: 148, height: 210, category: 'CLASSIC EDITION', uses: ['소설', '에세이', '일반 단행본'], description: '한 손에 자연스럽게 잡히는 익숙한 크기로, 다양한 단행본에 두루 어울립니다.' },
  { name: '4·6판', short: '4·6판', width: 128, height: 188, category: 'POCKET EDITION', uses: ['시집', '에세이', '휴대용 도서'], description: '가볍게 들고 다니기 좋은 아담한 판형입니다. 짧은 글과 시를 담기에도 좋아요.' },
  { name: '4·6배판', short: '4·6배판', width: 188, height: 257, category: 'LARGE EDITION', uses: ['교재', '문제집', '전문서적'], description: '넉넉한 지면에 도표와 내용을 시원하게 담을 수 있어 학습용·전문 서적에 적합합니다.' },
  { name: '국배판 (A4)', short: 'A4', width: 210, height: 297, category: 'A4 FORMAT', uses: ['잡지', '화보집', '학습교재'], description: '이미지와 시각 자료를 크게 보여주기 좋은 넓은 판형으로, 잡지와 화보집에 많이 쓰입니다.' },
];

const grid = document.querySelector('#format-grid');
let selected = 0;

formats.forEach((format, index) => {
  const button = document.createElement('button');
  button.className = 'format-card';
  button.type = 'button';
  button.setAttribute('aria-pressed', String(index === 0));
  button.innerHTML = `<span class="card-top"><span class="card-index">0${index + 1}</span><span class="card-category">${format.category}</span></span><span class="mini-stage"><span class="mini-page" style="--ratio:${format.width}/${format.height}"><span>${format.short}</span></span></span><span class="card-bottom"><span><strong>${format.name}</strong><small>${format.width} × ${format.height} mm</small></span><span class="card-arrow" aria-hidden="true">↗</span></span>`;
  button.addEventListener('click', () => selectFormat(index));
  grid.append(button);
});

function selectFormat(index) {
  selected = index;
  const format = formats[index];
  document.querySelectorAll('.format-card').forEach((card, i) => card.setAttribute('aria-pressed', String(i === index)));
  document.querySelector('#selected-name').textContent = format.name;
  document.querySelector('#selected-number').textContent = `0${index + 1} / 05`;
  document.querySelector('#selected-description').textContent = format.description;
  document.querySelector('#selected-size').innerHTML = `${format.width} × ${format.height} <small>mm</small>`;
  document.querySelector('#width-mark').textContent = `${format.width} mm`;
  document.querySelector('#height-mark').textContent = `${format.height} mm`;
  document.querySelector('#selected-uses').replaceChildren(...format.uses.map(use => {
    const tag = document.createElement('span'); tag.textContent = use; return tag;
  }));
  const page = document.querySelector('#book-page');
  page.style.setProperty('--ratio', `${format.width}/${format.height}`);
  page.setAttribute('aria-label', `${format.name} 페이지 미리보기`);
}

selectFormat(selected);
